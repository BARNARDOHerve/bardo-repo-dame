import express from 'express';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadConfig} from './irembopay.js';
import {irembopayPayments} from './payments.js';
import {startSimulator} from './simulator.js';
import {onlineGames} from './games.js';
import {dashboardRoutes} from './stats.js';
import {limiter} from './limits.js';
import './public/providers.js';
import os from 'node:os';
import http from 'node:http';
const dir=path.dirname(fileURLToPath(import.meta.url));
if(process.env.PAYMENT_MODE && process.env.PAYMENT_MODE!=='mock') throw new Error('Only mock payment mode is implemented; live payments disabled');
const irembo=loadConfig(process.env);
// The app serves both the pages and the API on one port: the first free one from 10965 to 10970.
// PORT names a single port instead.
const ports=process.env.PORT?[Number(process.env.PORT)]:[10965,10966,10967,10968,10969,10970];
let port;
// 127.0.0.1 keeps the app on this computer; 0.0.0.0 also lets devices on the same network connect.
const host=process.env.HOST||'127.0.0.1';
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
// Without this, the database restarting would take the server down with it. The pool reconnects.
pool.on('error',e=>console.error('Lost a database connection:',e.message));
await pool.query(await fs.readFile(path.join(dir,'schema.sql'),'utf8'));
const dropOldSessions=()=>pool.query('DELETE FROM sessions WHERE expires_at<now()').catch(e=>console.error('Could not remove old sessions:',e.message));
await dropOldSessions();
setInterval(dropOldSessions,60*60000).unref();
const app=express();app.disable('x-powered-by');
// A tunnel running on this computer passes the visitor's address in X-Forwarded-For.
app.set('trust proxy','loopback');
const failedLogins=limiter({max:10,windowMs:15*60000}),registrations=limiter({max:20,windowMs:60*60000});
const tooMany=res=>fail(res,429,'Too many attempts. Try again in a few minutes.');
app.use((req,res,next)=>{res.set({'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",'X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'});next()});
const deposits=irembopayPayments({config:irembo,pool,tx:fn=>tx(fn),fail:(res,code,error)=>fail(res,code,error),uuid:s=>uuid(s)});
deposits.webhook(app);
app.use(express.json({limit:'16kb'}));app.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next()});
const PROVIDERS=globalThis.DameProviders.map(p=>p.id);
const hash=t=>crypto.createHash('sha256').update(t).digest('hex');
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
const fail=(res,code,error)=>res.status(code).json({error});
async function tx(fn){const c=await pool.connect();try{await c.query('BEGIN');const v=await fn(c);await c.query('COMMIT');return v}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
function registrationProblem(name,email,password){
  if(typeof name!=='string'||name.trim().length<2||name.length>80)return 'Enter a name of 2 to 80 characters.';
  if(typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email))return 'Enter a valid email address.';
  if(typeof password!=='string'||password.length<10)return 'Use a password of at least 10 characters.';
  if(Buffer.byteLength(password)>72)return 'That password is too long. Use 72 characters or fewer.';
  return null;
}
async function session(userId){const token=crypto.randomBytes(32).toString('hex');await pool.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '12 hours')",[hash(token),userId]);return token}
async function auth(req,res,next){try{const t=req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!t)return fail(res,401,'Login required');const r=await pool.query('SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>now()',[hash(t)]);if(!r.rowCount)return fail(res,401,'Session expired');req.user=r.rows[0].user_id;req.token=hash(t);next()}catch(e){next(e)}}
deposits.routes(app,auth);
const games=onlineGames({pool,tx,fail,uuid,turnSeconds:Number(process.env.DAME_TURN_SECONDS||60)});
games.routes(app,auth);
games.startClock();
dashboardRoutes(app,auth,{pool});
app.post('/api/register',async(req,res,next)=>{try{const {name,email,password}=req.body??{};const problem=registrationProblem(name,email,password);if(problem)return fail(res,400,problem);if(registrations.blocked(req.ip))return tooMany(res);registrations.hit(req.ip);const passwordHash=await bcrypt.hash(password,12);const user=await tx(async c=>{const r=await c.query('INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email',[name.trim(),email.toLowerCase(),passwordHash]);const u=r.rows[0];await c.query('INSERT INTO wallets VALUES($1)',[u.id]);await c.query("INSERT INTO ledger_accounts VALUES($1,$2,'wallet')",['wallet:'+u.id,u.id]);return u});res.status(201).json({user,token:await session(user.id)})}catch(e){if(e.code==='23505')return fail(res,409,'Email already registered');next(e)}});
app.post('/api/login',async(req,res,next)=>{try{const {email,password}=req.body??{};if(typeof email!=='string'||typeof password!=='string'||Buffer.byteLength(password)>72)return fail(res,400,'Wrong email or password.');const who=req.ip+' '+email.toLowerCase();if(failedLogins.blocked(who))return tooMany(res);const r=await pool.query('SELECT id,name,email,password_hash FROM users WHERE email=$1',[email.toLowerCase()]);const u=r.rows[0];if(!u||!await bcrypt.compare(password,u.password_hash)){failedLogins.hit(who);return fail(res,401,'Wrong email or password.')}failedLogins.clear(who);delete u.password_hash;res.json({user:u,token:await session(u.id)})}catch(e){next(e)}});
app.post('/api/logout',auth,async(req,res,next)=>{try{await pool.query('DELETE FROM sessions WHERE token_hash=$1',[req.token]);res.json({ok:true})}catch(e){next(e)}});
app.get('/api/wallet',auth,async(req,res,next)=>{try{const balance=await pool.query('SELECT COALESCE(sum(amount),0)::text balance FROM ledger_entries WHERE account_id=$1',['wallet:'+req.user]);const history=await pool.query('SELECT id,direction,provider,amount::text,status,gateway,created_at FROM payment_transactions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30',[req.user]);res.json({currency:'RWF',mode:'mock',balance:balance.rows[0].balance,transactions:history.rows})}catch(e){next(e)}});
app.post('/api/payments/mock',auth,async(req,res,next)=>{try{const {direction,provider,amount,idempotencyKey}=req.body??{};if(!['deposit','withdrawal'].includes(direction)||!PROVIDERS.includes(provider)||!Number.isSafeInteger(amount)||amount<1||amount>1000000||!uuid(idempotencyKey))return fail(res,400,'Invalid mock transaction');const result=await tx(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[req.user]);const existing=await c.query('SELECT id,direction,provider,amount::text,status,gateway FROM payment_transactions WHERE user_id=$1 AND idempotency_key=$2',[req.user,idempotencyKey]);if(existing.rowCount){const p=existing.rows[0];if(p.gateway!=='mock'||p.direction!==direction||p.provider!==provider||p.amount!==String(amount))return {conflict:true};return p}const bal=await c.query('SELECT COALESCE(sum(amount),0)::bigint balance FROM ledger_entries WHERE account_id=$1',['wallet:'+req.user]);if(direction==='withdrawal'&&BigInt(bal.rows[0].balance)<BigInt(amount))return {insufficient:true};const r=await c.query("INSERT INTO payment_transactions(user_id,idempotency_key,direction,provider,amount,status,reference) VALUES($1,$2,$3,$4,$5,'succeeded',$6) RETURNING id,direction,provider,amount::text,status",[req.user,idempotencyKey,direction,provider,amount,crypto.randomUUID()]);const id=r.rows[0].id;const signed=direction==='deposit'?amount:-amount;await c.query('INSERT INTO ledger_entries(transaction_id,account_id,amount) VALUES($1,$2,$3),($1,$4,$5)',[id,'wallet:'+req.user,signed,'mock_cash',-signed]);await c.query('INSERT INTO audit_logs(user_id,action) VALUES($1,$2)',[req.user,'mock_'+direction]);return r.rows[0]});if(result.conflict)return fail(res,409,'Idempotency key reused with different request');if(result.insufficient)return fail(res,409,'Insufficient mock balance');res.json(result)}catch(e){next(e)}});
app.get('/api/health',async(req,res,next)=>{try{await pool.query('SELECT 1');res.json({ok:true,paymentMode:'mock',irembopay:irembo.mode,livePayments:false})}catch(e){next(e)}});
// An unknown API address answers in the same shape as every other error, not with a web page.
app.use('/api',(req,res)=>fail(res,404,'Not found'));
app.use(express.static(path.join(dir,'public'),{index:'index.html',setHeaders:res=>res.set('Cache-Control','no-cache')}));app.use((e,req,res,next)=>{
  // A request that cannot be read is the sender's mistake, not a server fault.
  if(e.status>=400&&e.status<500)return fail(res,e.status,e.status===413?'Request too large':'Invalid request');
  console.error(e);fail(res,500,'Server error');
});
if(irembo.mode==='simulator'){const sim=await startSimulator({secretKey:irembo.secretKey,callbackUrl:()=>`http://127.0.0.1:${port}/api/webhooks/irembopay`,delayMs:Number(process.env.IREMBOPAY_SIM_DELAY_MS||3000)});irembo.baseUrl=sim.url}
const listen=candidate=>new Promise((resolve,reject)=>{const s=http.createServer(app);s.once('error',reject);s.listen(candidate,host,resolve)});
for(const candidate of ports){try{await listen(candidate);port=candidate;break}catch(e){if(e.code!=='EADDRINUSE'&&e.code!=='EACCES')throw e;console.log(`Port ${candidate} is busy`)}}
if(!port)throw new Error(`No free port: ${ports.join(', ')} are all in use`);
console.log(`DAME sandbox: http://127.0.0.1:${port} (IremboPay: ${irembo.mode})`);
if(host==='0.0.0.0')for(const n of Object.values(os.networkInterfaces()).flat())if(n.family==='IPv4'&&!n.internal)console.log(`On the same network: http://${n.address}:${port}`);
