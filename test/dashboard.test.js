// Runs the dashboard script against a minimal stand-in for the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/dashboard.js', import.meta.url), 'utf8');

function element(tag = 'div') {
  const node = {
    tag, textContent: '', hidden: false, value: '', children: [], dataset: {}, style: {}, clientWidth: 0,
    classList: { add() {}, remove() {}, toggle() {} },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute() {}, toggleAttribute() {}, hasAttribute: () => false, addEventListener() {},
    cloneNode: () => element(tag), querySelector: () => element(),
  };
  return node;
}
// All the text inside an element.
const text = (node) => (typeof node === 'string' ? node : [node.textContent, ...node.children.map(text)].join(' '));

test('the home screen lists the games, and the top players by name', async () => {
  const elements = {}, listeners = {};
  const get = (id) => (elements[id] ??= element());
  const game = { opponent: 'Bosco', color: 'white', result: 'won', reason: 'resigned', change: 16, rating: 1216, at: '2026-12-01T10:00:00Z' };
  const record = { played: 1, won: 1, drawn: 0, lost: 0 };
  const data = {
    player: { name: 'Aline', rating: 1216, peak: 1216, rank: 1, ranked: 2 }, totals: record, byColor: { white: record, black: record },
    streak: { result: 'won', length: 1 }, bestWinStreak: 1, games: [game], endings: [{ reason: 'resigned', total: 1 }],
    leaders: [{ rank: 1, name: 'Aline', rating: 1216, played: 1, won: 1, you: true }],
  };
  const context = vm.createContext({
    document: { getElementById: get, createElement: element, createElementNS: (_, tag) => element(tag), querySelector: () => element(), querySelectorAll: () => [] },
    window: { addEventListener: (name, then) => { listeners[name] = then; }, dispatchEvent() {} },
    matchMedia: () => ({ matches: false }), ResizeObserver: class { observe() {} }, CustomEvent: class {},
    AbortSignal, fetch: async () => ({ ok: true, status: 200, json: async () => data }),
  });
  vm.runInContext(source, context);
  listeners['dame:session']({ detail: { token: 't', user: { name: 'Aline' } } });
  await new Promise((done) => setTimeout(done, 20));

  assert.equal(get('dashMessage').textContent, '', 'the dashboard loaded');
  assert.match(text(get('leaders')), /Aline \(you\)/);
  assert.doesNotMatch(text(get('leaders')), /Bosco/);
  assert.match(text(get('dashGames')), /Bosco/);
});
