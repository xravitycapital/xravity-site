// 《激励局》课堂同步：学生加入班级后，每局学习报告自动上传；老师凭班级码 + 教师密钥在看板读取全班数据。
// 只存课堂需要的最少信息（姓名、学号、班级与游戏内学习记录），不存 IP、邮箱或设备信息。
// Storage: Cloudflare D1 (binding JLJ_DB). Without the binding every route answers 503 and the
// game falls back to the offline report export, so this module is safe to ship before the database exists.

const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_BODY = 65536;
const MAX_CLASS_REPORTS = 20000;
const MAX_STUDENT_DAILY = 200;
const MAX_CLASS_CREATES_DAILY = 10;
const PAGE = 1000;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS jlj_class (code TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'zh', created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jlj_report (id INTEGER PRIMARY KEY AUTOINCREMENT, cls TEXT NOT NULL, who TEXT NOT NULL, d TEXT NOT NULL, sd TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE (cls, who, d, sd))`,
  `CREATE INDEX IF NOT EXISTS jlj_report_cls ON jlj_report (cls, id)`,
  `CREATE TABLE IF NOT EXISTS jlj_hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL)`,
];
/** @type {WeakSet<D1Database>} */
const ready = new WeakSet();

/**
 * @typedef {{ fail:(e:string,s:number)=>Response, privateHeaders:(h?:HeadersInit)=>Headers, sameOriginWrite:(r:Request)=>boolean }} Helpers
 */

/** @param {unknown} env @returns {D1Database|null} */
function database(env) {
  const db = /** @type {{JLJ_DB?:D1Database}} */ (env).JLJ_DB;
  return db && typeof db.prepare === 'function' ? db : null;
}

/** @param {number} n */
function randomCode(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let s = '';
  for (const b of bytes) s += CODE_ABC[b % CODE_ABC.length];
  return s;
}

/** @param {string} s */
async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** @param {unknown} v @param {number} max */
function str(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** @param {string|null} v */
function normCode(v) {
  const c = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{6}$/.test(c) ? c : '';
}

/** @param {Request} request @returns {Promise<unknown>} */
async function boundedJson(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); return undefined; }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  try { return JSON.parse(text); } catch (_) { return null; }
}

/** @param {D1Database} db */
async function ensureSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready.add(db);
}

/** Counts one hit against a daily budget; true when the budget is spent. @param {D1Database} db @param {string} key @param {number} max */
async function overBudget(db, key, max) {
  const now = Date.now(), day = Math.floor(now / 86400000);
  const k = key + ':' + day;
  const row = /** @type {{n:number}|null} */ (await db.prepare(
    'INSERT INTO jlj_hits (k, n, exp) VALUES (?1, 1, ?2) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n'
  ).bind(k, (day + 2) * 86400000).first());
  if (Math.random() < 0.02) await db.prepare('DELETE FROM jlj_hits WHERE exp < ?1').bind(now).run();
  return !!row && row.n > max;
}

/**
 * @param {Request} request @param {D1Database} db @param {string} code @param {Helpers} h
 * @returns {Promise<Response|{code:string,name:string,lang:string}>}
 */
async function teacherClass(request, db, code, h) {
  const m = /^Bearer\s+([A-Za-z0-9]{16,64})$/.exec(request.headers.get('Authorization') || '');
  if (!code || !m) return h.fail('Teacher key required', 401);
  const row = /** @type {{code:string,name:string,lang:string,key_hash:string}|null} */ (await db.prepare(
    'SELECT code, name, lang, key_hash FROM jlj_class WHERE code = ?1'
  ).bind(code).first());
  // Same answer for an unknown class and a wrong key, so codes cannot be probed with the key endpoint.
  if (!row || row.key_hash !== await sha256(m[1])) return h.fail('Wrong class code or teacher key', 403);
  return row;
}

/**
 * @param {Request} request
 * @param {unknown} env
 * @param {URL} url
 * @param {Helpers} h
 * @returns {Promise<Response>}
 */
export async function jiliju(request, env, url, h) {
  const ok = (/** @type {unknown} */ body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: h.privateHeaders({ 'Content-Type': 'application/json; charset=utf-8' }) });
  const route = url.pathname.slice('/api/jiliju/'.length);
  const write = request.method === 'POST' || request.method === 'DELETE';
  if (!['class', 'report', 'reports'].includes(route)) return h.fail('Not found', 404);
  if (!write && request.method !== 'GET') return h.fail('Method not allowed', 405);
  if (write && !h.sameOriginWrite(request)) return h.fail('Origin not allowed', 403);
  const db = database(env);
  if (!db) return h.fail('Class sync is not configured', 503);
  await ensureSchema(db);

  if (route === 'class' && request.method === 'GET') {
    const code = normCode(url.searchParams.get('c'));
    const row = code ? /** @type {{name:string,lang:string}|null} */ (await db.prepare('SELECT name, lang FROM jlj_class WHERE code = ?1').bind(code).first()) : null;
    return row ? ok({ code, name: row.name, lang: row.lang }) : h.fail('Class not found', 404);
  }

  if (route === 'class' && request.method === 'POST') {
    const input = /** @type {{name?:unknown,lang?:unknown}|null|undefined} */ (await boundedJson(request));
    const name = str(input?.name, 40);
    if (!name) return h.fail('Class name required', 400);
    const lang = input?.lang === 'en' ? 'en' : 'zh';
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (await overBudget(db, 'mk:' + (await sha256('jlj-class:' + ip)).slice(0, 16), MAX_CLASS_CREATES_DAILY)) return h.fail('Too many classes created today', 429);
    const key = randomCode(24), keyHash = await sha256(key);
    for (let i = 0; i < 5; i++) {
      const code = randomCode(6);
      const res = await db.prepare('INSERT OR IGNORE INTO jlj_class (code, name, key_hash, lang, created) VALUES (?1, ?2, ?3, ?4, ?5)')
        .bind(code, name, keyHash, lang, Date.now()).run();
      if (res.meta.changes) return ok({ code, key, name, lang }, 201);
    }
    return h.fail('Could not allocate a class code', 503);
  }

  if (route === 'class' && request.method === 'DELETE') {
    const t = await teacherClass(request, db, normCode(url.searchParams.get('c')), h);
    if (t instanceof Response) return t;
    await db.batch([
      db.prepare('DELETE FROM jlj_report WHERE cls = ?1').bind(t.code),
      db.prepare('DELETE FROM jlj_class WHERE code = ?1').bind(t.code),
    ]);
    return ok({ ok: true });
  }

  if (route === 'report' && request.method === 'POST') {
    const input = /** @type {{c?:unknown,r?:Record<string,unknown>}|null|undefined} */ (await boundedJson(request));
    if (input === undefined) return h.fail('Report is too large', 413);
    const code = normCode(typeof input?.c === 'string' ? input.c : '');
    const r = input?.r;
    if (!code || !r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1) return h.fail('Invalid report', 400);
    const n = str(r.n, 24), s = str(r.s, 24), d = str(r.d, 20), sd = str(String(r.sd ?? ''), 40);
    if (!n || !s || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(d)) return h.fail('Invalid report', 400);
    const cls = /** @type {{name:string}|null} */ (await db.prepare('SELECT name FROM jlj_class WHERE code = ?1').bind(code).first());
    if (!cls) return h.fail('Class not found', 404);
    if (await overBudget(db, 'up:' + code + ':' + s, MAX_STUDENT_DAILY)) return h.fail('Too many reports today', 429);
    const count = /** @type {{n:number}|null} */ (await db.prepare('SELECT COUNT(*) AS n FROM jlj_report WHERE cls = ?1').bind(code).first());
    if (count && count.n >= MAX_CLASS_REPORTS) return h.fail('Class report limit reached', 507);
    // The class shown on the dashboard is the class the student joined, not free text.
    const body = JSON.stringify({ ...r, n, s, c: cls.name, cc: code });
    const res = await db.prepare('INSERT OR IGNORE INTO jlj_report (cls, who, d, sd, body, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(code, s, d, sd, body, Date.now()).run();
    return ok({ ok: true, dup: !res.meta.changes });
  }

  if (route === 'reports' && request.method === 'GET') {
    const t = await teacherClass(request, db, normCode(url.searchParams.get('c')), h);
    if (t instanceof Response) return t;
    const after = Math.max(0, Math.floor(Number(url.searchParams.get('after')) || 0));
    const rows = /** @type {{id:number,body:string}[]} */ ((await db.prepare(
      'SELECT id, body FROM jlj_report WHERE cls = ?1 AND id > ?2 ORDER BY id LIMIT ?3'
    ).bind(t.code, after, PAGE).all()).results);
    const reports = [];
    for (const x of rows) { try { reports.push(JSON.parse(x.body)); } catch (_) { /* skip corrupt row */ } }
    return ok({ code: t.code, name: t.name, lang: t.lang, reports, last: rows.length ? rows[rows.length - 1].id : after, more: rows.length === PAGE });
  }

  return h.fail('Method not allowed', 405);
}
