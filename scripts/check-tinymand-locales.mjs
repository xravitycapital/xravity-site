// Run after astro build. This checks rendered pages without downloading software.
import { readFileSync as read, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {pad} from '../src/data/control-pad.ts';
const copy=JSON.parse(read('src/data/tinymand-locales.json','utf8'));
const html = path => read('dist'+path+'index.html','utf8');
const root = html('/tinymand/');
const markup = [...root.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(x=>x.includes('navigator.languages'));
assert(markup);
function route(languages, saved, site, hash='#windows'){
  const location = {href:'https://xravity.xyz/tinymand/?utm_source=test'+hash, replace(url){this.href=String(url)}};
  runInNewContext(markup,{URL,location,navigator:{languages},localStorage:{getItem:k=>k==='xravity_lang'?site:saved}});
  const dest=new URL(location.href);
  assert.equal(dest.search,'?utm_source=test');
  assert.equal(dest.hash,hash);
  return dest.pathname;
}
for(const [hint,expected] of Object.entries({'zh-HK':'zh-hant','zh-TW':'zh-hant','zh-CN':'','pt-BR':'pt-br','pt-PT':'pt-pt','ja-JP':'ja','no-NO':'nb','fr-CA':'fr','he-IL':'he','en-US':'en','xx':'en'}))
  assert.equal(route([hint]),expected?'/tinymand/'+expected+'/':'/tinymand/',hint);
assert.equal(route(['ja'],'es','zh'),'/tinymand/es/');
assert.equal(route(['ja'],null,'zh'),'/tinymand/');
assert.equal(route(['ja'],null,null,'#recovery_token=test'),'/tinymand/');
const known = new Set(read('dist/sitemap-0.xml','utf8').match(/https:\/\/xravity.xyz\/tinymand\/[a-z-]+\//g));
const zip=pad.windows.repo+'/releases/download/v'+pad.windows.release+'/'+pad.windows.file;
const dmg=pad.repo+'/releases/download/v'+pad.release+'/'+pad.appleSilicon.file;
for(const {code} of [...pad.languages,{code:''}]){
  const path='/tinymand/'+(code?code.toLowerCase()+'/':'');
  const s=html(path);
  const community=[...s.matchAll(/<a [^>]*id="community"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.equal(community.length,1,path);
  assert(community[0][0].includes('href="'+pad.repo+'/discussions"'),path);
  const label=copy[code]?.community ?? (code==='en'?'GitHub community':'GitHub 社区');
  assert(community[0][1].includes(label),path);
  if(code)assert(known.has('https://xravity.xyz'+path),path);
  assert(s.includes('rel="canonical" href="https://xravity.xyz'+path+'"'),path);
  assert.equal([...s.matchAll(/<option /g)].length,pad.languages.length,path);
  for(const {code:other} of pad.languages)assert(s.includes('hreflang="'+other+'" href="https://xravity.xyz/tinymand/'+other.toLowerCase()+'/"'),path+' '+other);
  for(const name of ['control','install','windows','windows-signing','languages','workflow'])assert(s.includes('id="'+name+'"'),name+path);
  for(const file of [dmg,zip])assert.equal(s.split('href="'+file+'"').length-1,2,path);
  for(const hash of [pad.windows.sha256,pad.appleSilicon.sha256])assert(s.includes(hash),path);
  for(const [,src] of s.matchAll(/<img [^>]*?src="(\/[^"]+)"/g))assert(existsSync('dist'+src),path+src);
  if(code==='ar'||code==='he') assert(s.includes('dir="rtl"'));
  if(code && !['en','zh-Hans'].includes(code)){
    const shot='images/control-pad/locales/windows/pad-'+code+'.png';
    assert(s.includes(existsSync('public/'+shot)?shot:'images/control-pad/locales/windows/pad-en.png'),path);
    for(const key of ['First-','Pad-'])assert(s.includes(key+code+'.png'),path);
  }
}
console.log('PASS',pad.languages.length,'localized pages + original, links, hashes, images, sitemap, language routing');
