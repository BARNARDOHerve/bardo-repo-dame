CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE NOT NULL, password_hash text NOT NULL, name text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS sessions(token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS wallets(user_id uuid PRIMARY KEY REFERENCES users(id));
CREATE TABLE IF NOT EXISTS ledger_accounts(id text PRIMARY KEY, owner_id uuid REFERENCES users(id), kind text NOT NULL);
INSERT INTO ledger_accounts(id,kind) VALUES ('mock_cash','mock_cash') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS payment_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), idempotency_key uuid NOT NULL, direction text NOT NULL CHECK(direction IN ('deposit','withdrawal')), provider text NOT NULL CHECK(provider IN ('MTN','AIRTEL')), amount bigint NOT NULL CHECK(amount>0), status text NOT NULL CHECK(status IN ('pending','succeeded','failed')), reference text NOT NULL UNIQUE, created_at timestamptz DEFAULT now(), UNIQUE(user_id,idempotency_key));
CREATE TABLE IF NOT EXISTS ledger_entries(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, transaction_id uuid NOT NULL REFERENCES payment_transactions(id), account_id text NOT NULL REFERENCES ledger_accounts(id), amount bigint NOT NULL CHECK(amount<>0), created_at timestamptz DEFAULT now(), UNIQUE(transaction_id,account_id));
CREATE OR REPLACE FUNCTION immutable_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ledger entries are immutable'; END $$;
DROP TRIGGER IF EXISTS ledger_immutable ON ledger_entries;
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION immutable_ledger();
CREATE TABLE IF NOT EXISTS webhook_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, provider text NOT NULL, event_id text NOT NULL, payload jsonb NOT NULL, received_at timestamptz DEFAULT now(), UNIQUE(provider,event_id));
CREATE TABLE IF NOT EXISTS audit_logs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id uuid REFERENCES users(id), action text NOT NULL, created_at timestamptz DEFAULT now());
-- IremboPay deposits
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS gateway text NOT NULL DEFAULT 'mock' CHECK(gateway IN ('mock','irembopay'));
ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS invoice_number text UNIQUE;
INSERT INTO ledger_accounts(id,kind) VALUES ('irembopay_clearing','irembopay_clearing') ON CONFLICT DO NOTHING;
-- Supabase publishes the public schema over its REST API. Row level security with no policies blocks
-- that route; the server connects as the table owner, which is not affected.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
-- Online games. state holds the board, whose turn it is and the draw counters.
CREATE TABLE IF NOT EXISTS games(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL CHECK(kind IN ('quick','invite')), code text UNIQUE, host_id uuid NOT NULL REFERENCES users(id), white_id uuid REFERENCES users(id), black_id uuid REFERENCES users(id), status text NOT NULL CHECK(status IN ('waiting','active','finished','cancelled')), state jsonb NOT NULL, winner text CHECK(winner IN ('white','black','draw')), reason text, move_deadline timestamptz, version integer NOT NULL DEFAULT 0, created_at timestamptz DEFAULT now(), finished_at timestamptz);
CREATE TABLE IF NOT EXISTS game_moves(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, game_id uuid NOT NULL REFERENCES games(id), ply integer NOT NULL, player_id uuid NOT NULL REFERENCES users(id), from_square smallint NOT NULL, to_square smallint NOT NULL, captured_square smallint, created_at timestamptz DEFAULT now(), UNIQUE(game_id,ply));
-- Databases made for the earlier 8x8 game: rename Red to White and close its unfinished games.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='games' AND column_name='red_id') THEN
    ALTER TABLE games RENAME COLUMN red_id TO white_id;
    ALTER TABLE games DROP CONSTRAINT games_winner_check;
    UPDATE games SET winner='white' WHERE winner='red';
    ALTER TABLE games ADD CONSTRAINT games_winner_check CHECK(winner IN ('white','black','draw'));
    UPDATE games SET status='cancelled', version=version+1 WHERE status IN ('waiting','active');
  END IF;
END $$;
ALTER TABLE games ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_moves ENABLE ROW LEVEL SECURITY;
-- Draw by agreement. draw_offer is the colour waiting for an answer; a player may offer once per move made.
ALTER TABLE games ADD COLUMN IF NOT EXISTS draw_offer text CHECK(draw_offer IN ('white','black'));
ALTER TABLE games ADD COLUMN IF NOT EXISTS draw_seq integer NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN IF NOT EXISTS white_offered boolean NOT NULL DEFAULT false;
ALTER TABLE games ADD COLUMN IF NOT EXISTS black_offered boolean NOT NULL DEFAULT false;
-- Test payments by bank or card as well as mobile money. The list matches public/providers.js.
ALTER TABLE payment_transactions DROP CONSTRAINT IF EXISTS payment_transactions_provider_check;
ALTER TABLE payment_transactions ADD CONSTRAINT payment_transactions_provider_check CHECK(provider IN ('MTN','AIRTEL','IM','BK','ECOBANK','BPR','EQUITY','GTBANK','MASTERCARD','VISA','AMEX'));
