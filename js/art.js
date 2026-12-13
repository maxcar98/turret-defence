// All graphics are drawn procedurally with canvas, so there are no image assets to manage.

const TAU = Math.PI * 2;
function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
const ell = (c, x, y, rx, ry) => { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.fill(); };
const circ = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
function rrect(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }

// ---------------------------------------------------------------- TERRAIN
const isPath = (c, r) => pathCells.has(c + ',' + r);

// Soft colour variation: a tiny random image stretched up with smoothing gives blurry patches.
function noiseLayer(c, cell, colA, colB, alpha) {
  const w = Math.ceil(MAP_W / cell) + 1, h = Math.ceil(MAP_H / cell) + 1;
  const n = document.createElement('canvas'); n.width = w; n.height = h;
  const g = n.getContext('2d'), R = rng(cell * 13 + 5);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { g.fillStyle = R() < .5 ? colA : colB; g.globalAlpha = .35 + R() * .65; g.fillRect(x, y, 1, 1); }
  c.save(); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.globalAlpha = alpha;
  c.drawImage(n, -cell / 2, -cell / 2, w * cell, h * cell); c.restore();
}

function buildTerrain() {
  const S = 2, cv = document.createElement('canvas');
  cv.width = MAP_W * S; cv.height = MAP_H * S;
  const c = cv.getContext('2d'), R = rng(7);
  c.scale(S, S);

  // ---- grass: base, broad patches, mid patches, subtle checker so the build grid is readable
  c.fillStyle = '#5a8b2c'; c.fillRect(0, 0, MAP_W, MAP_H);
  noiseLayer(c, 110, '#3f6e20', '#86b248', .55);
  noiseLayer(c, 36, '#477a25', '#74a63a', .4);
  for (let cx = 0; cx < COLS; cx++) for (let cy = 0; cy < ROWS; cy++) {
    if (isPath(cx, cy)) continue;
    c.fillStyle = (cx + cy) % 2 ? 'rgba(255,255,230,.035)' : 'rgba(0,25,0,.045)';
    c.fillRect(cx * CELL, cy * CELL, CELL, CELL);
  }
  // blades in clumps
  const greens = ['#3f6f1f', '#4f8226', '#659a31', '#78ad3e', '#8cbf4c', '#34601a'];
  for (let i = 0; i < 9000; i++) {
    const x = R() * MAP_W, y = R() * MAP_H, n = 3 + Math.floor(R() * 4), col = greens[Math.floor(R() * greens.length)];
    c.strokeStyle = col; c.lineWidth = 1.1;
    for (let k = 0; k < n; k++) {
      const bx = x + (R() - .5) * 6, by = y + (R() - .5) * 4, h = 3 + R() * 6, lean = (R() - .5) * 4;
      c.beginPath(); c.moveTo(bx, by); c.quadraticCurveTo(bx + lean * .3, by - h * .6, bx + lean, by - h); c.stroke();
    }
  }
  // tiny flowers and clover
  const petals = ['#f6f1d4', '#f2d65a', '#e98fb8', '#a6c8f2', '#ffffff'];
  for (let i = 0; i < 700; i++) {
    const x = R() * MAP_W, y = R() * MAP_H;
    if (isPath(Math.floor(x / CELL), Math.floor(y / CELL))) continue;
    c.fillStyle = petals[Math.floor(R() * petals.length)]; c.beginPath(); c.arc(x, y, .9 + R() * .9, 0, TAU); c.fill();
    c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(x - .4, y + 1.2, .8, 1.4);
  }

  // ---- dirt
  const pc = document.createElement('canvas'); pc.width = pc.height = 256;
  const p = pc.getContext('2d'); p.fillStyle = '#8f6f49'; p.fillRect(0, 0, 256, 256);
  const dirts = ['#7a5b3a', '#a2825a', '#6d4f33', '#ab9068', '#866642', '#5f4529'];
  for (let i = 0; i < 520; i++) {
    p.fillStyle = dirts[Math.floor(R() * dirts.length)]; p.globalAlpha = .18 + R() * .35;
    p.beginPath(); p.ellipse(R() * 256, R() * 256, 4 + R() * 22, 3 + R() * 12, R() * 3, 0, TAU); p.fill();
  }
  p.globalAlpha = .35; p.strokeStyle = '#4c3520'; p.lineWidth = 1;      // hairline cracks
  for (let i = 0; i < 26; i++) { let x = R() * 256, y = R() * 256; p.beginPath(); p.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (R() - .5) * 26; y += (R() - .5) * 26; p.lineTo(x, y); } p.stroke(); }
  p.globalAlpha = 1;
  for (let i = 0; i < 360; i++) { p.fillStyle = R() < .5 ? '#5a4128' : '#c2a77f'; p.fillRect(R() * 256, R() * 256, 1 + R() * 2, 1 + R() * 2); }

  const stroke = (w, style, blur, color) => {
    c.save(); c.strokeStyle = style; c.lineWidth = w; c.lineJoin = 'miter'; c.lineCap = 'butt';
    if (blur) { c.shadowColor = color || 'rgba(30,20,5,.6)'; c.shadowBlur = blur; }
    c.beginPath(); WP.forEach((q, i) => i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)); c.stroke(); c.restore();
  };
  stroke(CELL * 2 + 6, 'rgba(50,34,18,.85)', 16);          // soft shadow and dark rim around the lane
  stroke(CELL * 2 - 2, c.createPattern(pc, 'repeat'));
  stroke(CELL * 2 - 18, 'rgba(235,200,150,.10)');          // lighter, well-trodden centre

  // pebbles on the dirt
  for (let i = 0; i < 2600; i++) {
    const x = R() * MAP_W, y = R() * MAP_H;
    if (!isPath(Math.floor(x / CELL), Math.floor(y / CELL))) continue;
    const w = 1 + R() * 2.6;
    c.fillStyle = 'rgba(40,25,10,.35)'; c.beginPath(); c.ellipse(x + .6, y + .9, w, w * .6, 0, 0, TAU); c.fill();
    c.fillStyle = R() < .5 ? '#b8a584' : '#8c7a5e'; c.beginPath(); c.ellipse(x, y, w, w * .7, 0, 0, TAU); c.fill();
  }
  // grass tufts overhanging the lane edges
  const edge = (c0, r0, dx, dy) => {
    const horiz = dx === 0, bx = (c0 + (dx > 0 ? 1 : 0)) * CELL, by = (r0 + (dy > 0 ? 1 : 0)) * CELL;
    for (let i = 0; i < 9; i++) {
      const along = R() * CELL, x = horiz ? c0 * CELL + along : bx + (R() - .5) * 3, y = horiz ? by + (R() - .5) * 3 : r0 * CELL + along;
      c.strokeStyle = greens[Math.floor(R() * greens.length)]; c.lineWidth = 1.2;
      for (let k = 0; k < 3; k++) { const h = 3 + R() * 5; c.beginPath(); c.moveTo(x + k - 1, y); c.lineTo(x + k - 1 + (R() - .5) * 3, y - h); c.stroke(); }
    }
  };
  for (const key of pathCells) {
    const [c0, r0] = key.split(',').map(Number);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c0 + dx, nr = r0 + dy;
      if (nc >= 0 && nr >= 0 && nc < COLS && nr < ROWS && !isPath(nc, nr)) edge(c0, r0, dx, dy);
    }
  }
  return cv;
}

// ---------------------------------------------------------------- TURRETS
// Drawn centred on the cell. o = { t: time, angle, recoil, flash, s: scale }
// Level shown on the pedestal: a 10-segment bar that fills up, and a rank colour (grey, bronze, silver, gold, cyan).
const RANK = ['#9aa0a8', '#c58b4a', '#d8dde4', '#f2c14e', '#57d0ff'];
function drawBase(c, color, lv = 1) {
  const g = c.createLinearGradient(0, -2, 0, 16); g.addColorStop(0, '#8a8f98'); g.addColorStop(1, '#3d4147');
  c.fillStyle = g; c.beginPath(); c.moveTo(-14, 16); c.lineTo(-10, 0); c.lineTo(10, 0); c.lineTo(14, 16); c.closePath(); c.fill();
  c.fillStyle = 'rgba(255,255,255,.18)'; c.fillRect(-10, 0, 20, 2);
  c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 1; c.beginPath();
  c.moveTo(-12, 8); c.lineTo(12, 8); c.moveTo(-3, 0); c.lineTo(-4, 8); c.moveTo(5, 8); c.lineTo(6, 16); c.stroke();
  c.fillStyle = color; c.fillRect(-13, 14, 26, 1.5);
  const rank = RANK[Math.min(4, (lv - 1) >> 1)];
  for (let i = 0; i < 10; i++) { c.fillStyle = i < lv ? rank : 'rgba(0,0,0,.45)'; c.fillRect(-12 + i * 2.5, 11, 2, 2.4); }
}
function metal(c, x, y, w, h, light = '#9aa0a8', dark = '#42464d') {
  const g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, light); g.addColorStop(1, dark);
  c.fillStyle = g; c.fillRect(x, y, w, h);
}
function flashAt(c, x, y, r, color, o) { if (o.flash > 0) { c.fillStyle = color; c.globalAlpha = Math.min(1, o.flash * 8); circ(c, x, y, r); c.globalAlpha = 1; } }

const HEAD = {
  gun(c, o) {
    c.fillStyle = '#7a4d22'; rrect(c, -12, -4, 24, 8, 2); c.fillStyle = '#9a6a35'; c.fillRect(-12, -4, 24, 2);
    c.rotate(o.angle);
    c.translate(-o.recoil * 3, 0);
    c.fillStyle = '#b07d44'; c.fillRect(-4, -2.5, 20, 5);
    c.strokeStyle = '#4a2f14'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(6, -10); c.quadraticCurveTo(14, 0, 6, 10); c.stroke();
    c.strokeStyle = '#e8e0c8'; c.lineWidth = 1; c.beginPath(); c.moveTo(6, -10); c.lineTo(o.recoil > .1 ? 1 : 8, 0); c.lineTo(6, 10); c.stroke();
    if (o.recoil < .1) { c.fillStyle = '#e8d36a'; c.beginPath(); c.moveTo(20, 0); c.lineTo(13, -3); c.lineTo(13, 3); c.fill(); }
  },
  cannon(c, o) {
    c.fillStyle = '#5a3a1c'; rrect(c, -12, -3, 24, 9, 3);
    c.fillStyle = '#2a1c10'; circ(c, -8, 6, 4.5); circ(c, 8, 6, 4.5); c.fillStyle = '#8a6a40'; circ(c, -8, 6, 1.5); circ(c, 8, 6, 1.5);
    c.save(); c.translate(0, -5); c.rotate(o.angle); c.translate(-o.recoil * 5, 0);
    metal(c, -6, -6, 24, 12, '#6b7078', '#23262b'); c.fillStyle = '#15171a'; c.fillRect(15, -7, 5, 14);
    c.fillStyle = '#e08a5e'; c.fillRect(-6, -6, 3, 12);
    flashAt(c, 24, 0, 8, '#ffb347', o);
    c.restore();
  },
  frost(c, o) {
    const pulse = .5 + .5 * Math.sin(o.t * 3);
    const g = c.createRadialGradient(0, -14, 1, 0, -14, 22); g.addColorStop(0, `rgba(160,225,255,${.45 + .25 * pulse})`); g.addColorStop(1, 'rgba(127,209,255,0)');
    c.fillStyle = g; c.fillRect(-24, -38, 48, 48);
    const shard = (x, h, w, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(x - w, 0); c.lineTo(x, -h); c.lineTo(x + w, 0); c.closePath(); c.fill(); c.fillStyle = 'rgba(255,255,255,.4)'; c.beginPath(); c.moveTo(x - w, 0); c.lineTo(x, -h); c.lineTo(x, 0); c.fill(); };
    shard(-7, 14, 4, '#5bb6e8'); shard(7, 12, 4, '#5bb6e8'); shard(0, 24 + pulse * 2, 6, '#9be0ff');
    flashAt(c, 0, -22, 9, '#ffffff', o);
  },
  toxin(c, o) {
    c.fillStyle = '#2b2b30'; c.beginPath(); c.ellipse(0, 0, 13, 9, 0, 0, Math.PI); c.fill();
    c.fillStyle = '#3d3d44'; ell(c, 0, -1, 14, 5);
    c.fillStyle = '#7ccb3d'; ell(c, 0, -2, 11, 3.6);
    for (let i = 0; i < 4; i++) {
      const ph = (o.t * .9 + i * .27) % 1, bx = Math.sin(i * 2.1) * 7;
      c.fillStyle = `rgba(170,240,110,${1 - ph})`; circ(c, bx, -3 - ph * 14, 1.5 + (i % 2));
    }
    flashAt(c, 0, -6, 9, '#b8ff7a', o);
  },
  flak(c, o) {
    c.fillStyle = '#3b2c52'; rrect(c, -11, -4, 22, 9, 3);
    c.save(); c.translate(0, -4); c.rotate(o.angle); c.translate(-o.recoil * 3, 0);
    metal(c, -2, -6, 22, 4, '#a58fd0', '#3b2c52'); metal(c, -2, 2, 22, 4, '#a58fd0', '#3b2c52');
    c.fillStyle = '#c58ae8'; c.fillRect(18, -7, 3, 6); c.fillRect(18, 1, 3, 6);
    flashAt(c, 24, 0, 7, '#e8c4ff', o);
    c.restore(); c.fillStyle = '#6a4d94'; circ(c, 0, -4, 6);
  },
  tesla(c, o) {
    metal(c, -3, -20, 6, 20, '#8a96b0', '#3a4256');
    for (let i = 0; i < 3; i++) { c.fillStyle = '#5a6a90'; c.fillRect(-7, -6 - i * 6, 14, 2.5); }
    const g = c.createRadialGradient(0, -24, 1, 0, -24, 14); g.addColorStop(0, 'rgba(200,225,255,.9)'); g.addColorStop(1, 'rgba(138,180,255,0)');
    c.fillStyle = g; c.fillRect(-16, -40, 32, 32);
    c.fillStyle = '#cfe2ff'; circ(c, 0, -24, 5);
    c.strokeStyle = 'rgba(190,220,255,.9)'; c.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) {
      const a = o.t * 7 + i * 2.1, r = 9 + 5 * Math.sin(o.t * 11 + i);
      c.beginPath(); c.moveTo(0, -24); c.lineTo(Math.cos(a) * r * .5, -24 + Math.sin(a) * r * .5); c.lineTo(Math.cos(a) * r, -24 + Math.sin(a) * r); c.stroke();
    }
    flashAt(c, 0, -24, 12, '#ffffff', o);
  },
  rail(c, o) {
    c.fillStyle = '#6a2f4c'; rrect(c, -12, -4, 24, 9, 3);
    c.save(); c.translate(0, -5); c.rotate(o.angle); c.translate(-o.recoil * 6, 0);
    metal(c, -8, -4, 36, 8, '#e0c8d6', '#6a3a55');
    for (let i = 0; i < 4; i++) { c.fillStyle = `rgba(255,158,199,${.5 + .5 * Math.sin(o.t * 6 - i)})`; c.fillRect(i * 7, -5, 2.5, 10); }
    flashAt(c, 30, 0, 9, '#ffe0f0', o);
    c.restore();
  },
  inferno(c, o) {
    c.fillStyle = '#3a2417'; c.beginPath(); c.moveTo(-12, -6); c.lineTo(12, -6); c.lineTo(8, 4); c.lineTo(-8, 4); c.closePath(); c.fill();
    c.fillStyle = '#6a3a1f'; c.fillRect(-12, -7, 24, 2);
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 7, h = 12 + 5 * Math.sin(o.t * 9 + i * 2) + (o.flash > 0 ? 6 : 0);
      const g = c.createLinearGradient(0, -6, 0, -6 - h); g.addColorStop(0, '#ff5a1f'); g.addColorStop(.6, '#ffa133'); g.addColorStop(1, 'rgba(255,230,120,0)');
      c.fillStyle = g; c.beginPath(); c.moveTo(x - 5, -6); c.quadraticCurveTo(x - 3, -6 - h * .6, x, -6 - h); c.quadraticCurveTo(x + 3, -6 - h * .6, x + 5, -6); c.fill();
    }
  },
  singularity(c, o) {
    const cy = -14;
    const g = c.createRadialGradient(0, cy, 2, 0, cy, 22); g.addColorStop(0, 'rgba(178,102,255,.6)'); g.addColorStop(1, 'rgba(178,102,255,0)');
    c.fillStyle = g; c.fillRect(-24, cy - 24, 48, 48);
    c.save(); c.translate(0, cy); c.rotate(o.t * 1.3); c.strokeStyle = 'rgba(210,150,255,.9)'; c.lineWidth = 2;
    c.beginPath(); c.ellipse(0, 0, 15, 5, 0, 0, TAU); c.stroke(); c.rotate(1.6); c.strokeStyle = 'rgba(130,80,220,.8)'; c.beginPath(); c.ellipse(0, 0, 13, 4, 0, 0, TAU); c.stroke(); c.restore();
    c.fillStyle = '#0b0614'; circ(c, 0, cy, 8); c.strokeStyle = '#b266ff'; c.lineWidth = 1; c.beginPath(); c.arc(0, cy, 8, 0, TAU); c.stroke();
    flashAt(c, 0, cy, 14, '#e6c8ff', o);
  },
  orbital(c, o) {
    c.fillStyle = '#6b5a20'; rrect(c, -11, -3, 22, 8, 3);
    c.save(); c.translate(0, -12); c.rotate(-.5 + Math.sin(o.t * .8) * .15);
    const g = c.createLinearGradient(-14, 0, 14, 0); g.addColorStop(0, '#fff2a8'); g.addColorStop(1, '#a8892a');
    c.fillStyle = g; c.beginPath(); c.ellipse(0, 0, 15, 7, 0, 0, Math.PI); c.fill(); c.fillStyle = '#e8d070'; ell(c, 0, 0, 15, 4);
    c.fillStyle = '#fff'; circ(c, 0, -3, 2); c.restore();
    c.strokeStyle = 'rgba(255,242,168,.7)'; c.lineWidth = 1.5; c.beginPath(); c.ellipse(0, -14, 20, 7, o.t * 1.5, 0, TAU); c.stroke();
    c.fillStyle = '#fff'; const a = o.t * 3; circ(c, Math.cos(a) * 20 * Math.cos(o.t * 1.5), -14 + Math.sin(a) * 7, 1.8);
    flashAt(c, 0, -14, 14, '#fffbe0', o);
  },
  comet(c, o) {
    c.fillStyle = '#243746'; c.beginPath(); c.moveTo(-13, 4); c.lineTo(-7, -14); c.lineTo(7, -14); c.lineTo(13, 4); c.closePath(); c.fill();
    c.fillStyle = '#3b5568'; c.fillRect(-9, -4, 18, 3);
    const g = c.createRadialGradient(0, -22, 1, 0, -22, 16); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.5, 'rgba(159,232,255,.55)'); g.addColorStop(1, 'rgba(159,232,255,0)');
    c.fillStyle = g; c.fillRect(-18, -40, 36, 36);
    c.fillStyle = '#e8fbff'; circ(c, 0, -22 + Math.sin(o.t * 2) * 1.5, 6);
    c.strokeStyle = 'rgba(159,232,255,.8)'; c.lineWidth = 1.5; c.beginPath(); c.ellipse(0, -22, 13, 4, o.t * 1.2, 0, TAU); c.stroke();
    flashAt(c, 0, -22, 14, '#ffffff', o);
  },
};

function drawTurretArt(c, type, x, y, o = {}) {
  o = { t: 0, angle: 0, recoil: 0, flash: 0, s: 1, lvl: 1, ...o };
  c.save(); c.translate(x, y); c.scale(o.s, o.s);
  c.fillStyle = 'rgba(0,0,0,.28)'; ell(c, 2, 15, 18, 6);
  drawBase(c, TURRET[type].color, o.lvl);
  if (o.lvl >= 7) { c.fillStyle = `rgba(255,240,160,${.10 + .06 * Math.sin(o.t * 3)})`; ell(c, 0, 4, 22, 14); }   // high-level turrets glow faintly
  c.translate(0, -2);
  HEAD[type](c, o);
  c.restore();
}

// ---------------------------------------------------------------- ENEMIES
const ES = 1.35 * (MOBILE ? 1.5 : 1);   // enemy sprite scale on the map (bigger on a phone, where the map is small)
function drawEnemyArt(c, e) {
  const d = e.type, r = d.r, ph = e.phase + e.walk, bob = Math.abs(Math.sin(ph)) * 2.2;
  c.save(); c.translate(e.x, e.y); c.scale(ES, ES);
  if (!d.flying) { c.fillStyle = 'rgba(0,0,0,.3)'; ell(c, 0, r * .7, r * .9, r * .35); }
  else { c.fillStyle = 'rgba(0,0,0,.22)'; ell(c, 0, r * 1.7, r * .8, r * .3); c.translate(0, -r * 1.1 + Math.sin(ph) * 2); }
  c.scale(e.face, 1);
  const eyes = (x, y, s = 1) => { c.fillStyle = '#fff'; circ(c, x, y, 2.4 * s); c.fillStyle = '#111'; circ(c, x + .8 * s, y, 1.2 * s); };
  const legs = (n, len, spread, col) => {
    c.strokeStyle = col; c.lineWidth = 2.4;
    for (let i = 0; i < n; i++) { const lx = -spread + (2 * spread / Math.max(1, n - 1)) * i, sw = Math.sin(ph * 1.6 + i * Math.PI) * 4; c.beginPath(); c.moveTo(lx, r * .3); c.lineTo(lx + sw, r * .3 + len); c.stroke(); }
  };
  if (d.boss) { c.strokeStyle = `rgba(255,70,50,${.45 + .25 * Math.sin(e.t * 5)})`; c.lineWidth = 3; c.beginPath(); c.ellipse(0, d.flying ? r * 1.7 : r * .7, r * 1.5, r * .6, 0, 0, TAU); c.stroke(); }
  switch (d.art || d.key) {
    case 'grunt':
      legs(2, 7, 4, '#6b5330');
      c.translate(0, -bob); c.fillStyle = d.color; rrect(c, -r * .8, -r, r * 1.6, r * 1.5, 5);
      c.fillStyle = '#7a5f36'; c.fillRect(-r * .8, -r * .1, r * 1.6, 3);
      eyes(3, -r * .45); c.fillStyle = '#5a3a2a'; c.fillRect(1, -r * .05 - 4, 6, 1.5);
      c.fillStyle = '#6b5330'; c.beginPath(); c.moveTo(-5, -r); c.lineTo(-8, -r - 5); c.lineTo(-1, -r); c.fill(); c.beginPath(); c.moveTo(3, -r); c.lineTo(6, -r - 5); c.lineTo(8, -r); c.fill();
      break;
    case 'runner':
      c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 1.2; for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(-r - 4 - i * 4, -4 + i * 4); c.lineTo(-r - 12 - i * 4, -4 + i * 4); c.stroke(); }
      legs(2, 7, 3, '#8a5524');
      c.translate(0, -bob); c.rotate(.18); c.fillStyle = d.color; ell(c, 0, -r * .4, r * 1.1, r * .8);
      c.fillStyle = '#d9772b'; c.beginPath(); c.moveTo(-r, -r * .9); c.lineTo(-r - 6, -r * 1.6); c.lineTo(-r * .2, -r); c.fill();
      eyes(r * .45, -r * .6, .9);
      break;
    case 'tank':
      legs(2, 7, 6, '#4a3a68');
      c.translate(0, -bob * .6); c.fillStyle = d.color; rrect(c, -r, -r * 1.1, r * 2, r * 1.8, 4);
      c.fillStyle = '#6a5290'; c.fillRect(-r, -r * .1, r * 2, 4);
      c.fillStyle = '#9aa0a8'; c.beginPath(); c.arc(0, -r * 1.1, r * .8, Math.PI, 0); c.fill(); c.fillStyle = '#e8e8e8'; c.fillRect(-1.5, -r * 1.9, 3, 5);
      c.fillStyle = '#ff6a3a'; c.fillRect(2, -r * .75, 5, 2.5);
      c.fillStyle = '#8a8f98'; rrect(c, -r - 4, -r * .6, 7, 12, 3);
      break;
    case 'flyer': {
      const flap = Math.sin(e.phase + e.t * 14);
      c.fillStyle = '#4a9cc8';
      for (const sd of [-1, 1]) { c.save(); c.scale(1, sd); c.rotate(flap * .6); c.beginPath(); c.moveTo(0, -1); c.lineTo(-r * 1.5, -r * 1.3); c.lineTo(-r * .3, -r * .1); c.lineTo(r * .6, -r * 1.1); c.closePath(); c.fill(); c.restore(); }
      c.fillStyle = d.color; ell(c, 0, 0, r * 1.1, r * .8);
      c.fillStyle = '#e8f6ff'; ell(c, 0, r * .25, r * .7, r * .4); eyes(r * .55, -r * .2, .9);
      c.fillStyle = '#f2c14e'; c.beginPath(); c.moveTo(r * 1.1, -1); c.lineTo(r * 1.6, 1); c.lineTo(r * 1.1, 3); c.fill();
      break; }
    case 'stoneback':
      legs(2, 5, 5, '#6b604e');
      c.translate(0, -bob * .5); c.fillStyle = '#7d725f'; c.beginPath(); c.ellipse(0, -r * .2, r, r * .9, 0, Math.PI, 0); c.lineTo(r, r * .3); c.lineTo(-r, r * .3); c.fill();
      c.fillStyle = d.color; for (const [x, y, w] of [[-r * .5, -r * .6, 5], [r * .1, -r * .85, 6], [r * .55, -r * .35, 5], [-r * .1, -r * .2, 5]]) { c.beginPath(); c.arc(x, y, w, 0, TAU); c.fill(); }
      c.fillStyle = '#5f5645'; ell(c, r + 2, 0, 5, 4); eyes(r + 3, -1, .7);
      break;
    case 'nullbug':
      c.strokeStyle = '#2f5a3a'; c.lineWidth = 1.6;
      for (let i = 0; i < 3; i++) for (const sd of [-1, 1]) { const sw = Math.sin(ph * 1.8 + i + (sd > 0 ? 1.5 : 0)) * 3; c.beginPath(); c.moveTo(-4 + i * 4, 0); c.lineTo(-6 + i * 4 + sw, sd * (r * .9)); c.stroke(); }
      c.translate(0, -bob * .4); c.fillStyle = d.color; ell(c, 0, 0, r * 1.2, r * .8);
      c.fillStyle = '#3f9a58'; ell(c, -r * .2, 0, r * .6, r * .65); c.strokeStyle = '#2f5a3a'; c.beginPath(); c.moveTo(-r * .2, -r * .65); c.lineTo(-r * .2, r * .65); c.stroke();
      c.fillStyle = '#2f5a3a'; circ(c, r * 1.1, 0, 4); eyes(r * 1.2, -1.5, .6);
      c.strokeStyle = '#2f5a3a'; c.beginPath(); c.moveTo(r * 1.2, -3); c.lineTo(r * 1.6, -r * .8); c.moveTo(r * 1.2, 1); c.lineTo(r * 1.7, r * .5); c.stroke();
      break;
    case 'boss':
      legs(2, 10, 8, '#7a2a25');
      c.translate(0, -bob * .5 - 2);
      c.fillStyle = d.color; rrect(c, -r, -r * 1.2, r * 2, r * 2, 8);
      c.fillStyle = '#a8352e'; c.fillRect(-r, -r * .1, r * 2, 5);
      c.fillStyle = '#f2e6c8'; c.beginPath(); c.moveTo(-r * .7, -r * 1.1); c.lineTo(-r * 1.1, -r * 1.9); c.lineTo(-r * .3, -r * 1.2); c.fill(); c.beginPath(); c.moveTo(r * .7, -r * 1.1); c.lineTo(r * 1.1, -r * 1.9); c.lineTo(r * .3, -r * 1.2); c.fill();
      c.fillStyle = '#ffd34a'; c.beginPath(); c.moveTo(-8, -r * 1.2); c.lineTo(-8, -r * 1.6); c.lineTo(-3, -r * 1.35); c.lineTo(0, -r * 1.7); c.lineTo(3, -r * 1.35); c.lineTo(8, -r * 1.6); c.lineTo(8, -r * 1.2); c.fill();
      c.fillStyle = '#ffe14a'; circ(c, 5, -r * .55, 3.2); circ(c, -5, -r * .55, 3.2); c.fillStyle = '#300'; c.fillRect(-7, -r * .1 - 3, 14, 2.5);
      break;
  }
  if (d.boss && d.art) {   // boss flavours reuse a normal enemy's body, plus a crown
    const y = d.flying ? -r * 1.4 : d.art === 'runner' ? -r * 1.5 : -r * 1.6;
    c.fillStyle = '#ffd34a'; c.beginPath(); c.moveTo(-7, y + 7); c.lineTo(-8, y); c.lineTo(-3.5, y + 3.5); c.lineTo(0, y - 2); c.lineTo(3.5, y + 3.5); c.lineTo(8, y); c.lineTo(7, y + 7); c.closePath(); c.fill();
    c.fillStyle = '#e0645c'; circ(c, 0, y + 4, 1.5);
  }
  c.restore();
}

// ---------------------------------------------------------------- PROJECTILES
function drawProjectile(c, p) {
  for (let i = 0; i < p.trail.length; i++) {
    const q = p.trail[i], k = (i + 1) / p.trail.length;
    c.globalAlpha = k * .5; c.fillStyle = p.color; circ(c, q.x, q.y, 1 + k * (p.big ? 3 : 1.6));
  }
  c.globalAlpha = 1; c.save(); c.translate(p.x, p.y); c.rotate(p.ang);
  switch (p.kind) {
    case 'gun': c.fillStyle = '#6b4a22'; c.fillRect(-8, -1, 12, 2); c.fillStyle = '#e8e8e8'; c.beginPath(); c.moveTo(7, 0); c.lineTo(3, -2.5); c.lineTo(3, 2.5); c.fill(); c.fillStyle = '#c0392b'; c.fillRect(-8, -2, 3, 4); break;
    case 'cannon': c.fillStyle = '#1b1b1f'; circ(c, 0, 0, 5); c.fillStyle = '#666'; circ(c, -1.5, -1.5, 1.8); break;
    case 'frost': c.fillStyle = '#bfeaff'; c.beginPath(); c.moveTo(7, 0); c.lineTo(0, -3.5); c.lineTo(-6, 0); c.lineTo(0, 3.5); c.fill(); break;
    case 'toxin': c.fillStyle = '#8bdc5a'; circ(c, 0, 0, 4.5); c.fillStyle = '#d4ffb0'; circ(c, -1.2, -1.2, 1.5); break;
    case 'flak': c.fillStyle = '#c58ae8'; circ(c, 0, 0, 4); c.fillStyle = '#fff'; circ(c, 0, 0, 1.6); break;
    case 'tesla': c.fillStyle = '#cfe2ff'; circ(c, 0, 0, 4); c.strokeStyle = '#8ab4ff'; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, 6, 0, TAU); c.stroke(); break;
    case 'inferno': { const g = c.createRadialGradient(0, 0, 1, 0, 0, 8); g.addColorStop(0, '#fff2a0'); g.addColorStop(.5, '#ff8a2a'); g.addColorStop(1, 'rgba(255,60,0,0)'); c.fillStyle = g; circ(c, 0, 0, 8); break; }
    case 'singularity': c.fillStyle = '#b266ff'; circ(c, 0, 0, 8); c.fillStyle = '#0b0614'; circ(c, 0, 0, 5); break;
    case 'orbital': { const g = c.createLinearGradient(-30, 0, 6, 0); g.addColorStop(0, 'rgba(255,242,168,0)'); g.addColorStop(1, '#fffbe0'); c.fillStyle = g; c.fillRect(-30, -3, 36, 6); c.fillStyle = '#fff'; circ(c, 4, 0, 4); break; }
    case 'comet': { const g = c.createLinearGradient(-40, 0, 6, 0); g.addColorStop(0, 'rgba(159,232,255,0)'); g.addColorStop(1, '#e8fbff'); c.fillStyle = g; c.fillRect(-40, -5, 46, 10); c.fillStyle = '#fff'; circ(c, 5, 0, 7); break; }
    default: c.fillStyle = p.color; circ(c, 0, 0, 3);
  }
  c.restore();
}
