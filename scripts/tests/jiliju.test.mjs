import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../../cloudflare/worker.mjs';

// Minimal D1 stand-in backed by node:sqlite, enough for the statements jiliju.mjs uses.
function d1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

const origin = 'https://xravity.xyz';
const unexpected = async () => { throw Error('Unexpected upstream fetch'); };
const env = { ASSETS: { fetch: async () => new Response('asset') }, JLJ_DB: d1() };
const call = (path, init = {}, e = env) => handle(new Request(origin + '/api/jiliju/' + path, init), e, unexpected);
const post = (path, body, headers = {}) => call(path, { method: 'POST', body: JSON.stringify(body), headers: { Origin: origin, 'Content-Type': 'application/json', ...headers } });
const report = (over = {}) => ({ v: 1, lg: 'zh', n: '小明', s: '2026001', c: '', d: '2026-11-30T10:00', sd: 'WTU', au: [[3, 2]], ev: [], ...over });

test('class sync answers 503 when the database is not bound, so the game falls back offline', async () => {
  const r = await call('class?c=ABCDEF', {}, { ASSETS: env.ASSETS });
  assert.equal(r.status, 503);
});

test('teacher creates a class, students upload, teacher reads with the key only', async () => {
  const made = await post('class', { name: '游戏化思维 1 班', lang: 'zh' });
  assert.equal(made.status, 201);
  const { code, key } = await made.json();
  assert.match(code, /^[A-Z0-9]{6}$/);
  assert.match(key, /^[A-Z0-9]{24}$/);

  const info = await call('class?c=' + code.toLowerCase());
  assert.deepEqual(await info.json(), { code, name: '游戏化思维 1 班', lang: 'zh' });

  assert.equal((await post('report', { c: code, r: report() })).status, 200);
  const dup = await post('report', { c: code, r: report() });
  assert.equal((await dup.json()).dup, true);
  assert.equal((await post('report', { c: code, r: report({ d: '2026-11-30T10:05' }) })).status, 200);

  assert.equal((await call('reports?c=' + code)).status, 401);
  assert.equal((await call('reports?c=' + code, { headers: { Authorization: 'Bearer WRONGKEYWRONGKEYWRONGKEY' } })).status, 403);
  const got = await call('reports?c=' + code, { headers: { Authorization: 'Bearer ' + key } });
  const data = await got.json();
  assert.equal(data.reports.length, 2);
  assert.equal(data.reports[0].c, '游戏化思维 1 班');
  assert.equal(data.reports[0].cc, code);
  const more = await call('reports?c=' + code + '&after=' + data.last, { headers: { Authorization: 'Bearer ' + key } });
  assert.equal((await more.json()).reports.length, 0);
  assert.equal(got.headers.get('Cache-Control'), 'no-store');

  const del = await call('class?c=' + code, { method: 'DELETE', headers: { Origin: origin, Authorization: 'Bearer ' + key } });
  assert.equal(del.status, 200);
  assert.equal((await call('class?c=' + code)).status, 404);
});

test('uploads are validated, same-origin, and size-capped', async () => {
  const { code } = await (await post('class', { name: 'B' })).json();
  assert.equal((await post('report', { c: 'NOPE00', r: report() })).status, 404);
  assert.equal((await post('report', { c: code, r: report({ s: '' }) })).status, 400);
  assert.equal((await post('report', { c: code, r: report({ v: 2 }) })).status, 400);
  assert.equal((await post('report', { c: code, r: report({ pad: 'x'.repeat(70000) }) })).status, 413);
  const cross = await call('report', { method: 'POST', body: JSON.stringify({ c: code, r: report() }), headers: { Origin: 'https://evil.example' } });
  assert.equal(cross.status, 403);
  assert.equal((await call('class', { method: 'POST', body: '{"name":"x"}' })).status, 403);
  assert.equal((await call('other')).status, 404);
});

test('class creation is rate limited per visitor', async () => {
  const e = { ...env, JLJ_DB: d1() };
  const mk = () => handle(new Request(origin + '/api/jiliju/class', { method: 'POST', body: '{"name":"R"}', headers: { Origin: origin, 'CF-Connecting-IP': '203.0.113.9' } }), e, unexpected);
  for (let i = 0; i < 10; i++) assert.equal((await mk()).status, 201);
  assert.equal((await mk()).status, 429);
});
