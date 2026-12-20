import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mountRibbons } from '../../src/scripts/ribbon.mjs';

const output = path => readFile(new URL('../../dist-cloudflare/' + path, import.meta.url), 'utf8');

test('only the TilJot site uses cobalt, including support and policy; Admin and games have no ribbon', async () => {
  for (const route of ['', 'vision/', 'blog/', 'resources/', 'blog/welcome-to-my-blog/', 'privacy/',
    'tiljot/', 'tiljot/support/', 'tiljot/privacy/']) {
    const html = await output(route + 'index.html');
    assert.equal(/<html[^>]*data-palette="cobalt"/.test(html), route.startsWith('tiljot/'), route);
    assert.match(html, /<canvas[^>]+data-ribbon="\w+"[^>]+aria-hidden="true"/, route);
    if (!route || route === 'tiljot/') {
      assert.match(html, /data-ribbon="watch"/);
      assert.match(html, /data-ribbon="sample"/);
    }
  }
  for (const route of ['admin/', 'games/jiliju/']) {
    assert.doesNotMatch(await output(route + 'index.html'), /data-ribbon=|\/assets\/Ribbon\./);
  }
});

// Exercise the real drawing/scheduling loop without a browser or audio devices.
function fixture(prefersReduced = false) {
  const page = Object.assign(new EventTarget(), { hidden: false, documentElement: { dataset: {} } });
  const motion = Object.assign(new EventTarget(), { matches: prefersReduced });
  let intersect, resize, serial = 0;
  const frames = new Map();
  const host = {
    document: page, devicePixelRatio: 3, performance: { now: () => 0 },
    matchMedia: q => { assert.equal(q, '(prefers-reduced-motion: reduce)'); return motion; },
    requestAnimationFrame(cb) { frames.set(++serial, cb); return serial; },
    cancelAnimationFrame(id) { frames.delete(id); },
    IntersectionObserver: class { constructor(cb) { intersect = cb; } observe() {} },
    ResizeObserver: class { constructor(cb) { resize = cb; } observe() {} },
  };
  function canvas(kind) {
    const gradient = () => ({ addColorStop() {} });
    const ctx = {
      draws: 0, clearRect() { this.draws++; this.lastPoint = 0; },
      lineTo(x,y) { assert.ok(Number.isFinite(x+y)); this.lastPoint += x*y; },
      setTransform() {}, transform() {}, save() {}, restore() {}, scale() {}, translate() {},
      moveTo() {}, beginPath() {}, closePath() {}, fillRect() {}, fill() {}, stroke() {}, arc() {}, clip() {},
      createRadialGradient: gradient, createLinearGradient: gradient,
    };
    return { dataset: { ribbon: kind }, getContext: () => ctx, ctx };
  }
  const watch = canvas('watch'), sample = canvas('sample');
  mountRibbons([watch,sample],host);
  const measure = (target,width,height) => resize([{target,contentRect:{width,height}}]);
  measure(watch,720,300);
  measure(sample,300,48);
  return {
    watch,sample,frames,measure,
    visible(target,isIntersecting) { intersect([{target,isIntersecting}]); },
    tick(time) {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach(fn => fn(time));
    },
    hide(value) { page.hidden = value; page.dispatchEvent(new Event('visibilitychange')); },
    reduce(value) { motion.matches = value; motion.dispatchEvent(new Event('change')); },
  };
}

test('one capped clock, no offscreen redraws, no animation in background tabs', () => {
  const r = fixture();
  assert.equal(r.frames.size,0);
  assert.equal(r.watch.width,1440);
  r.visible(r.watch,true);
  r.visible(r.sample,true);
  assert.equal(r.frames.size,1);
  const before = r.watch.ctx.lastPoint;
  r.tick(12);
  assert.equal(r.watch.ctx.draws,1);
  r.tick(36);
  assert.notEqual(r.watch.ctx.lastPoint,before);
  r.visible(r.watch,false);
  r.tick(76);
  assert.equal(r.watch.ctx.draws,2);
  assert.equal(r.sample.ctx.draws,3);
  r.hide(true);
  assert.equal(r.frames.size,0);
  r.measure(r.sample,240,40);
  assert.equal(r.sample.ctx.draws,3);
  r.hide(false);
  assert.equal(r.frames.size,1);
  r.visible(r.sample,false);
  assert.equal(r.frames.size,0);
});

test('reduced motion shows a still frame and respects live preference changes', () => {
  const r = fixture(true);
  r.visible(r.watch,true);
  const still = r.watch.ctx.lastPoint;
  assert.ok(still);
  assert.equal(r.frames.size,0);
  r.measure(r.watch,390,162.5);
  assert.equal(r.watch.ctx.lastPoint,still);
  r.reduce(false);
  r.tick(40);
  const playing = r.watch.ctx.lastPoint;
  assert.notEqual(playing,still);
  r.reduce(true);
  assert.equal(r.frames.size,0);
  r.hide(true);
  r.hide(false);
  assert.equal(r.watch.ctx.lastPoint,playing);
  assert.equal(r.frames.size,0);
});
