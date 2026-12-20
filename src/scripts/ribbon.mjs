// TilJot B · 流光. Same strand geometry and dark swatches as the owner's
// ribbon() demo, but a continuous, silent envelope instead of an audio meter.
const { sin, cos, PI } = Math;
const gold = ['#fff0c8', '#f1be65', '#d27c1f'];
const cobalt = ['#d8efff', '#8cb8ff', '#606fff'];

function breath(t) {
  return .69 + .16 * sin(t * 1.32) + .09 * cos(t * 2.37) + .04 * sin(t * 3.73);
}

function grain(i) {
  const n = sin(i * 75.894 + 5.713) * 7789.663;
  return n - Math.floor(n);
}

// Allocate the tiny drifting flecks once, not per strand/frame.
const dust = Array.from({ length: 180 }, (_, i) => ({
  x: grain(i), y: grain(i + 125) - .5, layer: grain(i + 27) * 2 - 1,
  speed: .016 + .018 * grain(i + 23), radius: .3 + grain(i + 8) * .63,
}));

function halo(ctx, x, y, rx, ry, color, opacity) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, color);
  g.addColorStop(.35, color + '78');
  g.addColorStop(1, color + '00');
  ctx.fillStyle = g;
  ctx.globalAlpha = opacity;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

// One path per filament. Three lit threads define the two edges and the fold.
function weave(ctx, colors, arc, t, width, height, pen, lines, pieces, count, level) {
  ctx.save();
  for (let i = 0; i <= lines; i++) {
    const l = i / lines;
    const k = l * 2 - 1;
    const lit = !i || i === lines || i === Math.round(lines * .56);
    ctx.beginPath();
    ctx.moveTo(0, arc(0, k));
    for (let j = 1; j <= pieces; j++) {
      const u = j / pieces;
      ctx.lineTo(u * width, arc(u, k));
    }
    if (lit) {
      ctx.strokeStyle = colors[2];
      ctx.globalAlpha = .075 * level;
      ctx.lineWidth = pen * 8;
      ctx.stroke();
      ctx.strokeStyle = colors[1];
      ctx.globalAlpha = .17 * level;
      ctx.lineWidth = pen * 3;
      ctx.stroke();
    }
    ctx.lineWidth = pen * (lit ? 1.02 : .55);
    ctx.strokeStyle = colors[lit || i % 3 === 0 ? 0 : 1];
    ctx.globalAlpha = (lit ? .91 : .18 + .26 * sin(PI * l) ** 2) * (.56 + .44 * level);
    ctx.stroke();
  }
  for (let i = 0; i < count; i++) {
    const s = dust[i];
    const u = (s.x + t * s.speed) % 1;
    ctx.fillStyle = colors[i % 2];
    ctx.globalAlpha = sin(PI * u) ** 1.4 * (.55 + .4 * cos(3 * t + i)) * level;
    ctx.beginPath();
    ctx.arc(width * u, arc(u, s.layer) + s.y * .35 * height, pen * s.radius, 0, 2 * PI);
    ctx.fill();
  }
  ctx.restore();
}

function ribbon(ctx, colors, t, w, h, pen, compact) {
  const level = breath(t);
  const amplitude = h * .48 * (.14 + .37 * breath(t - .225) + .52 * level + .16 * breath(t - .105));
  const arc = (u, k) => {
    const z = sin(4.9 * PI * u - 1.97 * t + 1.65 * k + .69 * sin(t * 1.56 + u * 2.8));
    const y = cos(2.94 * PI * u + 1.15 * t - .82 * k);
    const v = (.62 * z + .34 * y + .18 * k * cos(8.7 * u - 1.9 * t)) * sin(PI * u) ** .78;
    return h / 2 - amplitude * v;
  };
  halo(ctx, w * .54, h / 2, w * .54, h * .52, colors[1], .15 * level);
  weave(ctx, colors, arc, t, w, h, pen, compact ? 11 : 20, compact ? 54 : 98, compact ? 0 : 63, level);
}

// Coordinates below refer to the single uncropped 1536 × 1024 source image.
// Mask the printed side waves behind the case, then project the display onto
// the glass independently, so the bezel/crown stay still even during hover.
function watch(ctx, colors, t, width, height) {
  ctx.save();
  ctx.scale(width / 1536, height / 640);
  ctx.translate(0, -128);
  const pen = Math.min(3, Math.max(2, 1360 / width));
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, 130);
  ctx.lineTo(546, 170);
  ctx.lineTo(438, 552);
  ctx.lineTo(432, 764);
  ctx.lineTo(0, 764);
  ctx.closePath();
  ctx.moveTo(1140, 130);
  ctx.lineTo(1120, 399);
  ctx.lineTo(1101, 443);
  ctx.lineTo(981, 443);
  ctx.lineTo(934, 602);
  ctx.lineTo(1050, 674);
  ctx.lineTo(1536, 764);
  ctx.lineTo(1536, 130);
  ctx.closePath();
  ctx.clip();
  // The right band runs in front of a section of woven strap. Feather
  // across that reflection instead of cutting out the strap itself.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 128, 565, 640);
  const edge = ctx.createLinearGradient(0, 433, 0, 632);
  for (const [pos, alpha] of [[0,'00'],[.18,'38'],[.34,'ef'],[.45,'ff'],[.67,'fc'],[.83,'55'],[1,'00']]) {
    edge.addColorStop(pos, '#000000' + alpha);
  }
  ctx.fillStyle = edge;
  ctx.fillRect(925, 400, 231, 300);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.moveTo(1138, 128);
  ctx.lineTo(1116, 406);
  ctx.lineTo(1096, 494);
  ctx.lineTo(1042, 670);
  ctx.lineTo(1536, 764);
  ctx.lineTo(1536, 128);
  ctx.fill();
  const drift = .42 * sin(t * .71);
  const flank = (u, k) => {
    // Gather the outer threads as they approach the edges of the case.
    const left = u < .5;
    const distance = left ? (u - .30) / .096 : (u - .65) / .136;
    const spread = 1 - .81 * Math.exp(-distance * distance);
    const center = 464 + (left ? -41 : 58) * (1 - spread);
    return center + 93 * cos(3.4 * PI * u - .93 + drift) * spread +
      spread * (78 * sin(5.1 * PI * u - t * .97 + k * 1.35)
        + 42 * k * cos(10 * u + t * .82) + 27 * sin(7 * u + k * 1.2 + t));
  };
  weave(ctx, colors, flank, t, 1536, 320, pen * .88, 30, 130, 180, .96);
  ctx.restore();

  // Spill soft light beyond the mask onto the case. Keep its full falloff
  // inside the canvas even at the extremes of the slow oscillation.
  for (const x of [267, 1240]) {
    const y = flank(x / 1536, 0);
    halo(ctx, x, 456 + (y - 456) * .65, 345, 158, colors[2], .22);
    halo(ctx, x, y, 210, 76, colors[1], .13);
  }
  ctx.transform(1, .137, -.287, 1, 498, 414);
  ctx.save();
  ctx.translate(201, 0);
  ctx.scale(246, 160);
  const glass = ctx.createRadialGradient(0, 0, .81, 0, 0, 1.02);
  glass.addColorStop(0, '#000');
  glass.addColorStop(1, '#0000');
  ctx.fillStyle = glass;
  ctx.fillRect(-.82, -1.02, 1.65, 2.04);
  ctx.restore();
  ctx.translate(4, -68);
  ribbon(ctx, colors, t, 390, 136, pen, false);
  ctx.restore();
}

export function mountRibbons(canvases, host = window) {
  const page = host.document;
  const colors = page.documentElement.dataset.palette === 'cobalt' ? cobalt : gold;
  const reduced = host.matchMedia('(prefers-reduced-motion: reduce)');
  const surfaces = new Map();
  const visible = new Set();
  let frame = 0, last = 0, phase = 4.4;

  function paint(canvas) {
    const { ctx, w, h } = surfaces.get(canvas);
    if (!w || !h || page.hidden) return;
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const kind = canvas.dataset.ribbon;
    if (kind === 'watch') watch(ctx, colors, phase, w, h);
    else {
      const compact = kind === 'badge' || kind === 'rule';
      ribbon(ctx, colors, phase, w, h, compact ? .78 : 1, compact);
    }
  }

  // Share one clock across visible instances. Bound the cost on high-refresh
  // screens and freeze the phase (rather than jumping) across suspensions.
  function tick(now) {
    const elapsed = now - last;
    if (elapsed >= 1000 / 30 - .5) {
      phase += Math.min(elapsed, 80) * .00068;
      last = now;
      for (const canvas of visible) paint(canvas);
    }
    frame = host.requestAnimationFrame(tick);
  }
  function sync() {
    if (reduced.matches || page.hidden || !visible.size) {
      host.cancelAnimationFrame(frame);
      frame = 0;
    } else if (!frame) {
      last = host.performance.now();
      frame = host.requestAnimationFrame(tick);
    }
  }
  const intersection = new host.IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        visible.add(target);
        paint(target);
      } else visible.delete(target);
    }
    sync();
  });
  const resize = new host.ResizeObserver(entries => {
    for (const { target, contentRect: { width: w, height: h } } of entries) {
      const surface = surfaces.get(target);
      const ratio = Math.min(2, Math.max(1.5, host.devicePixelRatio), 1536 / w);
      surface.w = w;
      surface.h = h;
      target.width = Math.round(w * ratio);
      target.height = Math.round(h * ratio);
      if (visible.has(target)) paint(target);
    }
  });
  for (const canvas of canvases) {
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    surfaces.set(canvas, { ctx, w: 0, h: 0 });
    resize.observe(canvas);
    intersection.observe(canvas);
  }
  reduced.addEventListener('change', sync);
  page.addEventListener('visibilitychange', () => {
    if (!page.hidden) for (const canvas of visible) paint(canvas);
    sync();
  });
}
