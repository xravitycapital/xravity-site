// Only this existing, public asset is routed through the Worker. No new storage,
// paid caching product, external upstream, or re-encoded video is involved.
import { FILM_VERSION, FILM_SIZE } from './film-info.mjs';
export const FILM_PATH = '/film/xravity-vision-web.mp4';

/** @param {string|null} value @param {number} size */
function interval(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  // Multipart and malformed/unknown units may be ignored (full representation).
  if (!match || (!match[1] && !match[2])) return null;
  const first = Number(match[1]), last = Number(match[2]);
  if (!match[1]) {
    if (!(last > 0)) return false;
    return { start:Math.max(0,size-last), end:size-1 };
  }
  if (!Number.isSafeInteger(first) || first >= size) return false;
  const end = match[2] ? Math.min(last,size-1) : size-1;
  if (end < first) return false;
  return { start:first, end };
}

/** @param {string} validator @param {Headers} headers */
function matchesIfRange(validator, headers) {
  if (validator.startsWith('W/')) return false;
  if (validator.startsWith('"')) return validator === headers.get('ETag');
  const modified = Date.parse(headers.get('Last-Modified') || '');
  const supplied = Date.parse(validator);
  return Number.isFinite(modified) && Number.isFinite(supplied) && modified <= supplied;
}

/** Stream only the requested interval; do not accumulate a 14 MB ArrayBuffer.
 * @param {ReadableStream<Uint8Array>} body @param {number} start @param {number} end
 */
function sliceBody(body, start, end) {
  const reader = body.getReader();
  let offset = 0;
  const sliced = new ReadableStream({
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) throw Error('Video asset ended before its declared length');
          const lo = Math.max(0,start-offset), hi = Math.min(value.byteLength,end+1-offset);
          offset += value.byteLength;
          if (hi > lo) controller.enqueue(value.subarray(lo,hi));
          if (offset > end) {
            controller.close();
            await reader.cancel();
            return;
          }
          if (hi > lo) return; // backpressure: read only as fast as the player
        }
      } catch (error) {
        controller.error(error);
        await reader.cancel().catch(() => {});
      }
    },
    async cancel(reason) { await reader.cancel(reason); },
  });
  // Workers uses FixedLengthStream to send an exact Content-Length. Node's unit
  // test runtime does not implement this Workers-only stream; Wrangler tests do.
  return typeof FixedLengthStream === 'undefined' ? sliced : sliced.pipeThrough(new FixedLengthStream(end-start+1));
}

/** @param {Request} request @param {Env} env */
export async function serveFilm(request, env) {
  const url = new URL(request.url);
  const headers = new Headers({
    'Content-Type':'video/mp4', 'Accept-Ranges':'bytes',
    'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY',
    'Referrer-Policy':'strict-origin-when-cross-origin',
  });
  if (url.hostname !== 'xravity.xyz') headers.set('X-Robots-Tag','noindex, nofollow, noarchive');
  if (!['GET','HEAD'].includes(request.method)) {
    headers.set('Allow','GET, HEAD');
    headers.set('Cache-Control','no-store');
    return new Response(null,{status:405,headers});
  }
  // Deliberately do NOT forward visitor cookies, auth, Range or validators: the
  // asset binding ignores Range; conditional responses have no body to slice.
  const asset = await env.ASSETS.fetch(new Request(url,{headers:{'Accept-Encoding':'identity'}}));
  if (asset.status !== 200 || !asset.body) {
    const failure = new Headers(asset.headers);
    failure.set('Cache-Control','no-store');
    return new Response(asset.body,{status:asset.status,headers:failure});
  }
  const size = Number(asset.headers.get('Content-Length') || FILM_SIZE);
  if (!Number.isSafeInteger(size) || size <= 0) {
    await asset.body.cancel();
    throw Error('Video asset requires a known length');
  }
  const etag = asset.headers.get('ETag');
  if (etag) headers.set('ETag',etag);
  const modified = asset.headers.get('Last-Modified');
  if (modified) headers.set('Last-Modified',modified);
  // Asset ETags are opaque platform hashes, not necessarily file MD5 hashes.
  // Use our build-verified content version for the immutable URL instead.
  headers.set('Cache-Control',url.searchParams.get('v') === FILM_VERSION
    ? 'public, max-age=31536000, immutable' : 'public, max-age=3600, must-revalidate');

  const noneMatch = request.headers.get('If-None-Match');
  if (noneMatch && (noneMatch.trim() === '*' || (etag && noneMatch.split(',').some(v => v.trim().replace(/^W\//,'') === etag.replace(/^W\//,''))))) {
    await asset.body.cancel();
    return new Response(null,{status:304,headers});
  }
  headers.set('Content-Length',String(size));
  if (request.method === 'HEAD') {
    await asset.body.cancel();
    return new Response(null,{headers});
  }
  const ifRange = request.headers.get('If-Range');
  const range = interval(ifRange && !matchesIfRange(ifRange,headers) ? null : request.headers.get('Range'),size);
  if (range === false) {
    await asset.body.cancel();
    headers.set('Content-Range',`bytes */${size}`);
    headers.set('Content-Length','0');
    headers.set('Cache-Control','no-store');
    return new Response(null,{status:416,headers});
  }
  if (range) {
    headers.set('Content-Range',`bytes ${range.start}-${range.end}/${size}`);
    headers.set('Content-Length',String(range.end-range.start+1));
    return new Response(sliceBody(asset.body,range.start,range.end),{status:206,headers});
  }
  return new Response(asset.body,{headers});
}
