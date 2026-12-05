import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../../cloudflare/worker.mjs';
import { FILM_VERSION } from '../../cloudflare/film-info.mjs';

const path = '/film/xravity-vision-web.mp4';
const bytes = new TextEncoder().encode('0123456789abcdefghijklmnopqrstuvwxyz');
const etag = '"film-test-version"';
const unexpected = async () => { throw Error('Video must never use external upstreams'); };
function fixture() {
  let cancelled = false, reads = 0;
  const requests = [];
  const env = { ASSETS: { fetch: async input => {
    requests.push(input);
    let offset = 0;
    return new Response(new ReadableStream({
      pull(controller) {
        reads++;
        if (offset >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(offset, offset + 4));
        offset += 4;
      },
      cancel() { cancelled = true; },
    }), { headers: { 'Content-Type':'video/mp4', 'Content-Length':String(bytes.length), ETag:etag } });
  } } };
  return { env, requests, get cancelled() { return cancelled; }, get reads() { return reads; } };
}
const req = (headers = {}, method = 'GET', suffix = '') => new Request('https://xravity.xyz' + path + suffix, { method, headers });

test('film byte probe is exactly 206 / requested bytes, never a whole-file 200', async () => {
  const f = fixture();
  const r = await handle(req({Range:'bytes=0-1',Authorization:'Bearer unrelated',Cookie:'private=1'}), f.env, unexpected);
  assert.equal(r.status,206);
  assert.equal(r.headers.get('Content-Range'),`bytes 0-1/${bytes.length}`);
  assert.equal(r.headers.get('Content-Length'),'2');
  assert.equal(r.headers.get('Accept-Ranges'),'bytes');
  assert.equal(await r.text(),'01');
  assert.equal(f.requests[0].headers.get('Range'),null);
  assert.equal(f.requests[0].headers.get('Authorization'),null);
  assert.equal(f.requests[0].headers.get('Cookie'),null);
  assert.ok(f.cancelled,'stop reading the full asset after the requested interval');
  assert.ok(f.reads < 9,'do not buffer the entire movie for a tiny probe');
});

test('film suffix, middle, open-ended and overlong end ranges preserve exact bytes', async () => {
  for (const [range,expected,start,end] of [
    ['bytes=10-15','abcdef',10,15], ['bytes=32-','wxyz',32,35],
    ['bytes=-3','xyz',33,35], ['bytes=34-999999','yz',34,35],
    ['bytes=-999999',new TextDecoder().decode(bytes),0,35],
  ]) {
    const r = await handle(req({Range:range}), fixture().env, unexpected);
    assert.equal(r.status,206,range);
    assert.equal(r.headers.get('Content-Range'),`bytes ${start}-${end}/${bytes.length}`);
    assert.equal(await r.text(),expected);
  }
});

test('unsatisfiable film intervals produce bounded 416 responses', async () => {
  for (const range of ['bytes=36-','bytes=15-10','bytes=-0','bytes=999999999999999999999999-']) {
    const f = fixture();
    const r = await handle(req({Range:range}), f.env, unexpected);
    assert.equal(r.status,416,range);
    assert.equal(r.headers.get('Content-Range'),`bytes */${bytes.length}`);
    assert.equal(await r.text(),'');
    assert.equal(r.headers.get('Cache-Control'),'no-store');
    assert.ok(f.cancelled);
  }
});

test('HEAD describes the full film, ignores Range and never reads its body', async () => {
  const f = fixture();
  const r = await handle(req({Range:'bytes=0-1'},'HEAD'), f.env, unexpected);
  assert.equal(r.status,200);
  assert.equal(r.headers.get('Content-Length'),String(bytes.length));
  assert.equal(r.headers.get('Accept-Ranges'),'bytes');
  assert.equal(await r.text(),'');
  assert.ok(f.cancelled);
});

test('conditional film requests and strong If-Range validators follow HTTP semantics', async () => {
  const f = fixture();
  const unchanged = await handle(req({'If-None-Match':`W/${etag}`}),f.env,unexpected);
  assert.equal(unchanged.status,304);
  assert.equal(await unchanged.text(),'');
  assert.ok(f.cancelled);
  const partial = await handle(req({Range:'bytes=0-1','If-Range':etag}),fixture().env,unexpected);
  assert.equal(partial.status,206);
  assert.equal(await partial.text(),'01');
  for (const validator of ['"stale"',`W/${etag}`]) {
    const full = await handle(req({Range:'bytes=0-1','If-Range':validator}),fixture().env,unexpected);
    assert.equal(full.status,200);
    assert.deepEqual(new Uint8Array(await full.arrayBuffer()),bytes);
  }
});

test('versioned film caching is immutable only for the build-verified content version', async () => {
  for (const [suffix,immutable] of [[`?v=${FILM_VERSION}`,true],['?v=stale',false],['',false]]) {
    const r = await handle(req({},'GET',suffix),fixture().env,unexpected);
    assert.equal(r.headers.get('Cache-Control').includes('immutable'),immutable);
    assert.equal(r.headers.get('Content-Type'),'video/mp4');
    assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');
    assert.equal(r.headers.get('X-Frame-Options'),'DENY');
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()),bytes);
  }
});

test('film mutations are rejected and unsupported range units/multipart fall back to full 200', async () => {
  for (const method of ['POST','PUT','DELETE','OPTIONS']) {
    const f = fixture();
    const r = await handle(req({},method),f.env,unexpected);
    assert.equal(r.status,405);
    assert.equal(r.headers.get('Allow'),'GET, HEAD');
    assert.equal(f.requests.length,0);
  }
  for (const range of ['items=0-2','bytes=0-1,3-4','bytes=invalid']) {
    const r = await handle(req({Range:range}),fixture().env,unexpected);
    assert.equal(r.status,200);
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()),bytes);
  }
});

test('video handling keeps previews noindex without touching other asset routes', async () => {
  const r = await handle(new Request('https://preview.workers.dev' + path,{headers:{Range:'bytes=0-1'}}),fixture().env,unexpected);
  assert.equal(r.status,206);
  assert.match(r.headers.get('X-Robots-Tag'),/noindex/);
  await r.arrayBuffer();
  const other = await handle(new Request('https://xravity.xyz/fonts/example.woff2'),fixture().env,unexpected);
  assert.equal(other.status,200);
  assert.equal(other.headers.get('Accept-Ranges'),null);
  await other.arrayBuffer();
});
