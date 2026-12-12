import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { initFilmPreload, shouldPreloadFilm } from '../../src/scripts/film-preload.mjs';

function setup(connectionOptions = {}) {
  const page = Object.assign(new EventTarget(),{hidden:false});
  const connection = Object.assign(new EventTarget(),connectionOptions);
  let callback, disconnected = false, loads = 0;
  const film = Object.assign(new EventTarget(),{paused:true,readyState:0,preload:'none',load(){loads++;}});
  class Observer {
    constructor(fn,options) { callback = fn; assert.equal(options.rootMargin,'400px 0px'); }
    observe(target) { assert.equal(target,film); }
    disconnect() { disconnected = true; }
  }
  const cleanup = initFilmPreload(film,{page,connection,Observer});
  return {page,film,connection,cleanup,near(value=true){callback([{isIntersecting:value}]);},get loads(){return loads;},get disconnected(){return disconnected;}};
}

test('film metadata warms only once near the viewport, without autoplay', () => {
  const s = setup();
  assert.equal(s.loads,0);
  s.near(false);
  assert.equal(s.loads,0);
  s.near();
  assert.equal(s.loads,1);
  assert.equal(s.film.preload,'metadata');
  assert.equal(s.film.paused,true);
  assert.ok(s.disconnected);
  s.near();
  assert.equal(s.loads,1);
});

test('poster is deferred until near the viewport even when video warming is disabled', () => {
  const s = setup({saveData:true});
  s.film.dataset = {poster:'/film/poster.jpg'};
  s.near(false);
  assert.equal(s.film.poster,undefined);
  s.page.hidden = true;
  s.near();
  assert.equal(s.film.poster,undefined);
  s.page.hidden = false;
  s.page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(s.film.poster,'/film/poster.jpg');
  assert.equal(s.loads,0);
  s.connection.saveData = false;
  s.connection.dispatchEvent(new Event('change'));
  assert.equal(s.loads,1);
});

test('film preloading respects data saving, slow networks and hidden pages', () => {
  for (const options of [{saveData:true},{effectiveType:'2g'},{effectiveType:'slow-2g'}]) {
    const s = setup(options);
    s.near();
    assert.equal(s.loads,0);
    s.cleanup();
  }
  const s = setup();
  s.page.hidden = true;
  s.near();
  assert.equal(s.loads,0);
  s.page.hidden = false;
  s.page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(s.loads,1);
  assert.equal(shouldPreloadFilm({saveData:false,effectiveType:'4g'}),true);
});

test('playing or already prepared video is never reset by warm-up', () => {
  for (const state of [{paused:false},{readyState:1}]) {
    const s = setup();
    Object.assign(s.film,state);
    s.near();
    assert.equal(s.loads,0);
  }
  const s = setup();
  s.film.dispatchEvent(new Event('play'));
  s.near(); // queued observer delivery after manual play must not reset it
  assert.ok(s.disconnected);
  assert.equal(s.loads,0);
  assert.doesNotThrow(() => initFilmPreload(null,{Observer:undefined}));
});

test('both pages keep the original movie bytes, versioned URL and no initial preload', async () => {
  const root = new URL('../../',import.meta.url);
  const file = await readFile(new URL('public/film/xravity-vision-web.mp4',root));
  const version = createHash('md5').update(file).digest('hex');
  assert.equal(version,'d210699c2f109c017dba56b7b01097fa','do not re-encode the approved film');
  for (const path of ['dist-cloudflare/index.html','dist-cloudflare/vision/index.html']) {
    const html = await readFile(new URL(path,root),'utf8');
    assert.ok(html.includes(`/film/xravity-vision-web.mp4?v=${version}`));
    assert.match(html,/<video[^>]+preload="none"[^>]+playsinline/);
    assert.doesNotMatch(html,/<video[^>]+autoplay/);
  }
  const config = await readFile(new URL('wrangler.jsonc',root),'utf8');
  assert.match(config,/"run_worker_first": \["\/.netlify\/\*", "\/api\/\*", "\/film\/xravity-vision-web.mp4"\]/);
  assert.doesNotMatch(config,/"run_worker_first": true|"\/film\/\*"/);
});
