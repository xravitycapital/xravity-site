import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
const root = new URL('../../dist-cloudflare/',import.meta.url);
const page = async route => readFile(new URL(route+'index.html',root),'utf8');
const routes = ['', 'vision/', 'tiljot/', 'blog/', 'resources/', 'tiljot/support/', 'tiljot/privacy/'];

test('public pages do not depend on remote fonts, and support documents stay dark', async () => {
  for (const route of routes) {
    const html = await page(route);
    assert.doesNotMatch(html,/fonts\.(googleapis|gstatic)\.com/,route);
    assert.match(html,/<html[^>]*data-theme="dark"/,route);
  }
});

test('every rendered translation key has both labels in the page without an extra round-trip', async () => {
  for (const route of ['', 'vision/', 'blog/', 'blog/welcome-to-my-blog/', 'resources/', 'privacy/']) {
    const html = await page(route);
    const data = JSON.parse(html.match(/<script[^>]*id="ui-labels"[^>]*>(.*?)<\/script>/s)[1]);
    for (const match of html.matchAll(/\bdata-i18n(?:-title|-aria|-placeholder)?="([\w-]+)"/g)) {
      for (const lang of ['zh','en']) assert.ok(data[lang][match[1]],route+lang+': '+match[1]);
    }
    assert.ok(data.en.menu_close && data.zh.menu_close);
    assert.doesNotMatch(html,/\/data\/translations\.json/);
  }
});

test('both entry points offer a small AVIF, WebP fallback, and an explicit text-only example', async () => {
  for (const route of ['', 'tiljot/']) {
    const html = await page(route);
    assert.match(html,/tiljot-signal[^" ]+\.webp/);
    assert.doesNotMatch(html,/<img[^>]*tiljot-logo\.png/);
    const small = html.match(/(\/assets\/tiljot-signal[^" ]+\.avif) 510w/);
    assert.ok(small,route);
    assert.ok((await stat(new URL(small[1].slice(1),root))).size < 20000);
    assert.match(html,/预设示例 · 不使用麦克风/);
  }
});

test('Chinese opens first on TilJot; download keeps the original gate, event and dark theme', async () => {
  const html = await page('tiljot/');
  assert.match(html,/<html lang="zh-CN"/);
  assert.match(html,/https:\/\/tiljot-beta-downloads\.netlify\.app\/\?lang=zh(?:&amp;|&)theme=dark/);
  assert.match(html,/data-analytics-event="download_entry_click"/);
  assert.match(html,/Mac 公测下载 · 需要密码/);
  assert.match(html,/Mac public beta · password required/);
});
