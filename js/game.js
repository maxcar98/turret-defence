// Game state, combat, input, side panel and main loop.

const $ = id => document.getElementById(id);
const cv = $('c'), ctx = cv.getContext('2d');
let G, terrain, scale = 1, dpr = 1;
const SAVE_KEY = MOBILE ? 'turret-defence-save-phone' : 'turret-defence-save-v2';   // the phone build grid is coarser, so it keeps its own save
const TOUCH = (() => { try { return MOBILE || matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } })();
const K = s => TOUCH ? '' : s;   // keyboard hints, left out on touch screens
const sfx = k => { if (MOBILE) Snd.ui(k); };   // interface sounds, phone only
if (MOBILE) document.documentElement.classList.add('mobile');
if (TOUCH) document.documentElement.classList.add('touch');

function newGame(save) {
  G = { gold: CONFIG.startGold, lives: CONFIG.startLives, round: 0, spawnQ: [], nextT: CONFIG.firstWaveDelay,
        enemies: [], turrets: [], proj: [], fx: [], beams: [], parts: [], texts: [],
        build: null, sel: null, hoverBuild: null, speed: 1, over: false, paused: false,
        mouse: { x: -99, y: -99 }, charge: 0, shock: null, lastInterest: 0, time: 0, hurt: 0,
        spell: {}, spellSeq: 0, lasers: [], comets: [], aim: null, spellSrc: {}, teamT: 0, teamMods: null, collapseT: 0, collapseAmt: 0, stats: {}, stunSrc: { type: 'stun', dmg: 0, acc: 0 }, nextId: 0 };   // stats: damage meter totals per turret type
  if (save) {
    try {
      Object.assign(G, { gold: save.gold, lives: save.lives, round: save.round, speed: save.speed || 1, nextT: 10 });
      for (const [k, on] of Object.entries(save.spells || {})) if (on && SPELLS[k] && !SPELLS[k].unit) G.spell[k] = { unlocked: true, cd: 0, active: 0 };
      G.spellSeq = save.spellSeq || 0;
      for (const s of save.turrets) {
        if (!TURRET[s.type]) continue;
        const t = makeTurret(s.type, s.c, s.r, s.spent); t.lv = s.lv || {}; t.level = s.level || 1; t.ms = s.ms || 0; t.mode = s.mode || 'first'; t.sp = s.sp && SPELLS[s.type] && SPELLS[s.type].unit ? s.sp : null; recompute(t); G.turrets.push(t);
      }
    } catch (e) { console.warn('save ignored', e); }
  }
}
function makeTurret(type, c, r, spent) {
  const t = { id: ++G.nextId, dmg: 0, acc: 0, peak: 0, type, c, r, x: (c + .5) * BCELL, y: (r + .5) * BCELL, level: 1, ms: 0, lv: {}, spent, cd: 0, sp: null, mode: 'first', angle: -Math.PI / 2, aim: -Math.PI / 2, recoil: 0, flash: 0 };
  recompute(t); return t;
}
function saveGame() {
  try {
    if (G.noSave) return;
    if (G.over) return localStorage.removeItem(SAVE_KEY);
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      gold: G.gold, lives: G.lives, round: G.round, speed: G.speed,   // enemies on the map are not saved
      spells: Object.fromEntries(Object.entries(G.spell).map(([k, v]) => [k, v.unlocked])), spellSeq: G.spellSeq,
      turrets: G.turrets.map(t => ({ type: t.type, c: t.c, r: t.r, level: t.level, ms: t.ms, lv: t.lv, spent: t.spent, mode: t.mode, sp: t.sp })) }));
  } catch (e) {}
}
function loadSave() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return null; } }

const turretCost = k => TURRET[k].cost;
const hitY = e => e.y + e.yo;

// ---------------------------------------------------------------- EFFECTS
function burst(x, y, color, n, speed, life, size = 2.2, grav = 0) {
  for (let i = 0; i < n && G.parts.length < 700; i++) {
    const a = Math.random() * TAU, v = speed * (.3 + Math.random() * .7);
    G.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, color, size: size * (.6 + Math.random() * .8), g: grav });
  }
}
function floatText(x, y, text, color, big) { if (G.texts.length < 60) G.texts.push({ x, y, text, color, big, life: 1.1, max: 1.1 }); }

// ---------------------------------------------------------------- COMBAT
// Damage meter: damage is credited to the source (a turret, or G.stunSrc for the stun blast). Only damage that actually
// removes hp counts, so overkill and shots at already-dead enemies add nothing.
const METER_TAU = 6;   // DPS shown is a rolling average over roughly this many seconds
const typeStat = k => G.stats[k] || (G.stats[k] = { dmg: 0, acc: 0, peak: 0, sold: 0 });
function credit(src, eff) {
  if (!src || eff <= 0) return;
  src.dmg += eff; src.acc += eff;
  const st = typeStat(src.type); st.dmg += eff; st.acc += eff;
}
function damage(e, a, src) {
  const amt = a * (e.vulnT > 0 ? 1 + e.vuln : 1) * (G.collapseT > 0 ? 1 + G.collapseAmt : 1);   // Collapse: every enemy takes extra damage
  credit(src, Math.min(amt, Math.max(0, e.hp)));
  e.hp -= amt;
}

function applyEffects(e, s, dmg, src) {
  damage(e, dmg, src);
  if (s.slow && !e.type.noSlow) { const f = 1 - Math.min(CONFIG.maxSlow, s.slow); e.slowF = e.slowT > 0 ? Math.min(e.slowF, f) : f; e.slowT = Math.max(e.slowT, s.slowDur); }   // slows never stack beyond the strongest
  if (s.stun && Math.random() < s.stun) {
    const immune = e.stunImm > 0 && !s.stunBreak;   // everyone (no-slow included) gets a short immunity after a stun. Storm ignores it.
    if (!immune) { e.stunT = Math.max(e.stunT, s.stunDur || CONFIG.stunHit); if (!s.stunBreak) e.stunImm = CONFIG.stunImmune; e.zapT = Math.max(e.zapT, .3); }
    else if (e.type.boss && G.time - (e.immuneMsg || -9) > 2) { e.immuneMsg = G.time; floatText(e.x, e.y - e.type.r - 22, 'stun cooldown', '#9aa4b0', false); }
  }
  if (s.poison && !e.type.noPoison) {
    const dps = s.poison * (e.type.poisonMul || 1);
    if (dps >= e.pDps || e.pT <= 0) { e.pDps = dps; e.pSrc = src; }   // poison damage is credited to whoever applied it
    e.pT = Math.max(e.pT, s.poisonDur);
    if (s.spread) e.plague = true;
  }
  if (s.vuln) { e.vuln = Math.max(e.vulnT > 0 ? e.vuln : 0, s.vuln); e.vulnT = 3; }
}
const canHit = (s, e) => e.type.flying ? s.air : s.ground;

function fire(t, e, s = t.s) {
  Snd.shot(t.type);
  const crit = Math.random() < s.crit, dmg = s.dmg * (crit ? s.critMul : 1), color = TURRET[t.type].color;
  t.recoil = 1; t.flash = .12;
  if (s.beam) {   // instant piercing line from turret through target to max range
    const dx = e.x - t.x, dy = hitY(e) - (t.y - 8), len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    for (const o of G.enemies) {
      if (o.hp <= 0 || !canHit(s, o)) continue;
      const ox = o.x - t.x, oy = hitY(o) - (t.y - 8), along = ox * ux + oy * uy, off = Math.abs(ox * uy - oy * ux);
      if (along > 0 && along <= s.range && off <= o.type.r + 4) { applyEffects(o, s, dmg, t); burst(o.x, hitY(o), color, 5, 90, .4); }
    }
    G.beams.push({ x1: t.x, y1: t.y - 8, x2: t.x + ux * s.range, y2: t.y - 8 + uy * s.range, t: .18, max: .18, c: color, w: 7 });
    return;
  }
  if (t.type === 'tesla') G.beams.push({ x1: t.x, y1: t.y - 22, x2: e.x, y2: hitY(e), t: .14, max: .14, c: TURRET.tesla.color, w: 5, bolt: true });   // a visible lightning bolt
  let x = t.x, y = t.y - 10;
  if (t.type === 'orbital') { x = e.x + (Math.random() - .5) * 60; y = hitY(e) - 540; }
  G.proj.push({ x, y, ang: 0, speed: TURRET[t.type].pspeed, target: e, s, dmg, crit, color, kind: t.type, src: t, trail: [], lx: e.x, ly: hitY(e), big: s.splash > 0 });
}

function projHit(p) {
  const s = p.s;
  const victims = s.splash > 0
    ? G.enemies.filter(e => e.hp > 0 && canHit(s, e) && Math.hypot(e.x - p.lx, hitY(e) - p.ly) <= s.splash)
    : (p.target.hp > 0 ? [p.target] : []);
  for (const e of victims) applyEffects(e, s, p.dmg, p.src);
  if (p.kind === 'inferno') {   // flames, not a big ring
    for (let i = 0; i < 6; i++) burst(p.lx + (Math.random() - .5) * s.splash, p.ly + (Math.random() - .5) * s.splash * .5, i % 2 ? '#ffd24a' : '#ff7a3d', 1, 40, .45, 2.4, -70);
  } else if (p.kind !== 'flak') {   // flak fires constantly, so its burst effects are left out - they flooded the screen
    if (s.splash > 0 && p.kind !== 'frost') G.fx.push({ x: p.lx, y: p.ly, r: s.splash, t: .3, max: .3, c: p.color });
    burst(p.lx, p.ly, p.color, s.splash > 0 ? 10 : 5, s.splash > 0 ? 130 : 80, .35);
  }
  if (p.crit) floatText(p.lx, p.ly - 14, 'CRIT', '#fff', false);
  if (s.chain) {   // lightning: jump to nearest not-yet-hit enemies
    const hit = new Set(victims); let from = p.target, dmg = p.dmg;
    for (let i = 0; i < s.chain; i++) {
      let best = null, bd = 160;
      for (const o of G.enemies) {
        if (hit.has(o) || o.hp <= 0 || !canHit(s, o)) continue;
        const d = Math.hypot(o.x - from.x, o.y - from.y);
        if (d < bd) { bd = d; best = o; }
      }
      if (!best) break;
      dmg *= s.chainKeep; applyEffects(best, s, dmg, p.src); hit.add(best);
      G.beams.push({ x1: from.x, y1: hitY(from), x2: best.x, y2: hitY(best), t: .18, max: .18, c: p.color, w: 4, bolt: true }); from = best;
    }
  }
}

// The stun blast charges with kills, not time. It stuns everything on the map and hurts a slice of each enemy's max hp
// (bosses get half the stun and far less damage, so it never trivialises them).
function stunBlast() {
  if (G.over || G.paused || G.charge < CONFIG.stunKills) return;
  G.charge = 0; sfx('stun');
  for (const e of G.enemies) {
    const boss = e.type.boss;
    e.stunT = Math.max(e.stunT, boss ? CONFIG.stunTime / 2 : CONFIG.stunTime);
    damage(e, e.maxhp * (boss ? CONFIG.stunDmgBoss : CONFIG.stunDmg), G.stunSrc);
    burst(e.x, hitY(e), '#ffe14a', 6, 120, .5, 2.2);
  }
  G.shock = { t: .9, max: .9 };
}

const killReward = e => Math.round(e.type.gold * CONFIG.killGoldMul * (1 + CONFIG.killGoldGrowth * e.round) * Math.pow(hpMul(e.round), CONFIG.killGoldExp));

function updateTurret(t, dt) {
  t.cd -= dt; if (t.sp && t.sp.cd > 0) t.sp.cd -= dt;   // a per-turret spell recharges on its own
  t.recoil = Math.max(0, t.recoil - dt * 7); t.flash = Math.max(0, t.flash - dt);
  t.angle += (((t.aim - t.angle + Math.PI * 3) % TAU) - Math.PI) * Math.min(1, dt * 14);   // turn smoothly
  const sp = G.spell[t.type];
  let s = sp && sp.active > 0 && SPELLS[t.type].mods ? withSpell(t.s, SPELLS[t.type].mods) : t.s;   // an active spell changes every turret of its type
  if (G.teamT > 0) s = withSpell(s, G.teamMods);                                                    // Rally cry changes every turret
  const inR = G.enemies.filter(e => e.hp > 0 && canHit(s, e) && Math.hypot(e.x - t.x, e.y - t.y) <= s.range);
  if (!inR.length) return;
  // 'first' = furthest along its own route (as a fraction, because a ground route is 11,700px and an air route 1,450px, so raw
  // distance would always favour ground enemies). Anything about to escape (under 6 seconds left) jumps the queue, soonest first.
  const eta = e => (e.route.len - e.d) / e.type.speed, prog = e => e.d / e.route.len;
  const key = { first: e => eta(e) < 6 ? -100 + eta(e) : -prog(e), last: prog, strong: e => -e.hp, close: e => Math.hypot(e.x - t.x, e.y - t.y) }[t.mode];
  inR.sort((a, b) => key(a) - key(b));
  t.aim = Math.atan2(hitY(inR[0]) - (t.y - 8), inR[0].x - t.x);
  if (t.cd > 0) return;
  for (let i = 0; i < Math.min(s.multi, inR.length); i++) fire(t, inR[i], s);
  t.cd = 1 / s.rate;
}

function spawnEnemy(type, round = G.round, col) {
  const def = ENEMY[type], mul = hpMul(round) * (def.flying ? airHpMul(round) : 1) * (def.boss ? 1 : CONFIG.packHp);   // bosses are not scaled up any further: their base hp already asks ~1.6x a normal wave
  G.enemies.push({ type: def, round, d: 0, hp: def.hp * mul, maxhp: def.hp * mul, x: -80, y: 80, slowT: 0, slowF: 1, stunT: 0, stunImm: 0, burns: [], zapT: 0, pT: 0, pDps: 0, vulnT: 0, vuln: 0, plague: false,
                   route: def.flying ? airRoute(col) : GROUND_ROUTE, off: def.flying ? 0 : (Math.random() - .5) * 26, face: 1, phase: Math.random() * 6, walk: 0, t: 0,
                   yo: def.flying ? -def.r * 1.1 : -def.r * .4 });
}

function update(dt) {
  if (G.over || G.paused) return;
  G.time += dt;
  if (G.shock && (G.shock.t -= dt) <= 0) G.shock = null;
  for (const k in G.spell) { const sp = G.spell[k]; if (sp.active > 0) sp.active -= dt; if (sp.cd > 0) sp.cd -= dt; }
  if (G.teamT > 0) G.teamT -= dt;
  if (G.collapseT > 0) G.collapseT -= dt;
  for (const e of G.enemies) if (e.burns.length) {   // Firestorm: every use is its own stack, each burning a share of max hp per second
    for (const b of e.burns) { b.t -= dt; const d = e.maxhp * b.pct * dt; credit(spellSource(b.type), Math.min(d, Math.max(0, e.hp))); e.hp -= d; }
    e.burns = e.burns.filter(b => b.t > 0);
    if (Math.random() < dt * 10) burst(e.x + (Math.random() - .5) * e.type.r, hitY(e) - e.type.r * .6, '#ff9a3d', 1, 26, .45, 1.8, -50);   // embers rising off it
  }
  for (const l of G.lasers) l.t -= dt;
  for (const c of G.comets) {   // a comet lands when its timer runs out, then its blast ring lingers a moment
    c.t -= dt;
    if (c.t <= 0 && !c.hit) {
      c.hit = true; const src = spellSource(c.type); let n = 0;
      for (const e of G.enemies) if (e.hp > 0 && Math.hypot(e.x - c.x, hitY(e) - c.y) <= c.r + e.type.r) { damage(e, c.dmg, src); e.zapT = 0; n++; }
      for (let i = 0; i < 40; i++) burst(c.x, c.y, i % 3 ? '#ffffff' : TURRET.comet.color, 1, 60 + Math.random() * 260, .8, 3, 0);
      floatText(c.x, c.y - 30, n ? fmt(c.dmg) : 'miss', TURRET.comet.color, true);
    }
  }
  G.comets = G.comets.filter(c => c.t > -.6);
  G.lasers = G.lasers.filter(l => l.t > 0);
  if (G.hurt > 0) G.hurt -= dt;

  G.nextT -= dt;
  if (G.nextT <= 0) startWave(false);
  if (G.spawnQ.length) {
    for (const q of G.spawnQ) if (q.at <= G.time) spawnEnemy(q.type, q.round, q.col);
    G.spawnQ = G.spawnQ.filter(q => q.at > G.time);
  }

  for (const e of G.enemies) {
    e.t += dt;
    if (e.slowT > 0) { e.slowT -= dt; if (Math.random() < dt * 6) burst(e.x, hitY(e), '#bfeaff', 1, 25, .5, 1.6); }
    if (e.stunT > 0) e.stunT -= dt;
    if (e.stunImm > 0) e.stunImm -= dt;
    if (e.zapT > 0) e.zapT -= dt;
    if (e.vulnT > 0) e.vulnT -= dt;
    if (e.pT > 0) { e.pT -= dt; const pd = e.pDps * dt; credit(e.pSrc, Math.min(pd, Math.max(0, e.hp))); e.hp -= pd; if (Math.random() < dt * 6) burst(e.x, hitY(e), '#8bdc5a', 1, 25, .6, 1.8, -30); }
    const f = e.stunT > 0 ? 0 : e.slowT > 0 ? e.slowF : 1;
    e.d += e.type.speed * f * dt; e.walk += e.type.speed * f * dt * .13;
    if (e.d >= e.route.len) { e.hp = 0; e.leaked = true; G.lives -= e.type.boss ? CONFIG.bossLeakLives : 1; G.hurt = .5; continue; }
    const p = posAt(e.route, e.d);
    e.x = p.x - p.dy * e.off; e.y = p.y + p.dx * e.off;
    if (Math.abs(p.dx) > .1) e.face = p.dx > 0 ? 1 : -1;
  }

  for (const t of G.turrets) updateTurret(t, dt);
  const decay = Math.exp(-dt / METER_TAU);
  for (const t of G.turrets) { t.acc *= decay; if (G.time > METER_TAU) t.peak = Math.max(t.peak, t.acc / METER_TAU); }
  for (const k in G.stats) G.stats[k].acc *= decay;
  G.stunSrc.acc *= decay;
  for (const p of G.proj) {
    if (p.target.hp > 0) { p.lx = p.target.x; p.ly = hitY(p.target); }
    const dx = p.lx - p.x, dy = p.ly - p.y, dist = Math.hypot(dx, dy), step = p.speed * dt;
    p.ang = Math.atan2(dy, dx);
    p.trail.push({ x: p.x, y: p.y }); if (p.trail.length > 7) p.trail.shift();
    if (dist <= step) { projHit(p); p.done = true; } else { p.x += dx / dist * step; p.y += dy / dist * step; }
  }
  G.proj = G.proj.filter(p => !p.done);

  for (const e of G.enemies) {
    if (e.hp > 0 || e.leaked || e.paid) continue;
    e.paid = true; const g = killReward(e); G.gold += g; G.charge = Math.min(CONFIG.stunKills, G.charge + 1);
    burst(e.x, hitY(e), e.type.color, e.type.boss ? 40 : 12, 110, .5, 2.6);
    floatText(e.x, e.y - e.type.r - 6, '+' + fmt(g), '#f2c14e', e.type.boss);
    if (e.plague && e.pT > 0)
      for (const o of G.enemies) if (o.hp > 0 && o !== e && !o.type.noPoison && Math.hypot(o.x - e.x, o.y - e.y) < 110) { o.pDps = Math.max(o.pDps, e.pDps); o.pSrc = e.pSrc; o.pT = Math.max(o.pT, e.pT); o.plague = true; }
  }
  G.enemies = G.enemies.filter(e => e.hp > 0);

  for (const f of G.fx) f.t -= dt;
  G.fx = G.fx.filter(f => f.t > 0);
  for (const b of G.beams) b.t -= dt;
  G.beams = G.beams.filter(b => b.t > 0);
  for (const q of G.parts) { q.x += q.vx * dt; q.y += q.vy * dt; q.vy += q.g * dt; q.vx *= .96; q.life -= dt; }
  G.parts = G.parts.filter(q => q.life > 0);
  for (const q of G.texts) { q.y -= 26 * dt; q.life -= dt; }
  G.texts = G.texts.filter(q => q.life > 0);

  if (G.lives <= 0) {
    G.over = true; try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
    $('overText').textContent = `Game over - reached round ${G.round}`; $('over').classList.add('show');
  }

}

// Waves come on a timer. Calling one early (early = true) skips the rest of the timer, but only once the current wave is dead.
// Every round pays interest on your bank as it starts, whether it came from the timer or from an early call.
// Cast a type's spell: every turret of that type gets the spell's stat changes for `dur` seconds. Deep freeze also freezes at once.
// Credit for spell damage goes to the turret type that cast it, so the damage meter shows it.
const spellSource = type => G.spellSrc[type] || (G.spellSrc[type] = { type, dmg: 0, acc: 0 });
const unitOwners = type => G.turrets.filter(t => t.type === type && t.sp).sort((a, b) => a.sp.seq - b.sp.seq);   // in the order they were bought
function castSpell(type, pos) {
  const def = SPELLS[type]; if (!def || G.over || G.paused) return;
  if (def.unit) return castUnitSpell(type, def, pos);
  const sp = G.spell[type]; if (!sp || !sp.unlocked || sp.cd > 0) return;
  sp.active = def.dur; sp.cd = def.cd + def.dur;
  for (const t of G.turrets) if (t.type === type) { G.fx.push({ x: t.x, y: t.y, r: 34, t: .5, max: .5, c: TURRET[type].color }); burst(t.x, t.y - 8, TURRET[type].color, 8, 90, .6, 2); }
  const live = G.enemies.filter(e => e.hp > 0), src = spellSource(type);
  if (def.kind === 'team') { G.teamT = def.dur; G.teamMods = def.team; }
  else if (def.kind === 'debuff') { G.collapseT = def.dur; G.collapseAmt = def.vuln; }
  else if (def.kind === 'strike') {
    const st = def.strike, targets = live.filter(e => e.type.flying ? st.air : st.ground).sort((a, b) => b.maxhp - a.maxhp).slice(0, st.count);
    for (const e of targets) {
      const amt = e.maxhp * (e.type.boss ? st.bossPct : st.pct);
      credit(src, Math.min(amt, Math.max(0, e.hp))); e.hp -= amt;
      G.fx.push({ x: e.x, y: hitY(e), r: 30, t: .4, max: .4, c: TURRET[type].color }); burst(e.x, hitY(e), TURRET[type].color, 10, 140, .5, 2.4);
      floatText(e.x, e.y - e.type.r - 14, '-' + Math.round(100 * (e.type.boss ? st.bossPct : st.pct)) + '%', TURRET[type].color, true);
    }
    G.shock = { t: .35, max: .35 };
  }
}
// Per-turret spells: each cast spends the use of the OLDEST bought turret that has recharged.
function castUnitSpell(type, def, pos) {
  const t = unitOwners(type).find(o => o.sp.cd <= 0); if (!t) return;
  if (def.aim && !pos) { G.aim = G.aim === type ? null : type; return; }   // aimed spells: the next click on the map picks the spot
  t.sp.cd = def.cd;
  G.fx.push({ x: t.x, y: t.y, r: 30, t: .45, max: .45, c: TURRET[type].color });
  if (def.kind === 'burn') {   // everything around THIS turret starts bleeding fire; uses stack
    let n = 0;
    for (const e of G.enemies) if (e.hp > 0 && Math.hypot(e.x - t.x, e.y - t.y) <= t.s.range) { e.burns.push({ pct: e.type.boss ? def.burn.bossPct : def.burn.pct, t: def.dur, type }); n++; }
    for (let i = 0; i < 14; i++) burst(t.x, t.y - 10, i % 2 ? '#ffd24a' : '#ff7a3d', 1, 160, .6, 2.6, -60);
    G.fx.push({ x: t.x, y: t.y, r: t.s.range, t: .35, max: .35, c: '#ff7a3d', thin: true });
  } else if (def.kind === 'comet') {   // lands after a short fall; the blow is a multiple of THIS turret's current shot
    G.comets.push({ x: pos.x, y: pos.y, t: .8, max: .8, r: def.radius, dmg: t.s.dmg * def.mult, type, from: { x: t.x, y: t.y } });
  } else if (def.kind === 'laser') {   // the enemy with the most hp left, whatever it is
    const target = G.enemies.filter(e => e.hp > 0).sort((a, b) => b.hp - a.hp)[0]; if (!target) { t.sp.cd = 0; return; }
    const amt = target.maxhp * def.pct; credit(spellSource(type), Math.min(amt, target.hp)); target.hp -= amt;
    G.lasers.push({ x: target.x, y: hitY(target), t: .7, max: .7, from: { x: t.x, y: t.y } });
    for (let i = 0; i < 16; i++) burst(target.x, hitY(target), i % 2 ? '#ffffff' : '#fff2a8', 1, 200, .6, 2.4);
    floatText(target.x, target.y - target.type.r - 16, '-' + Math.round(100 * def.pct) + '%', '#fff2a8', true);
  }
}
const waveCleared = () => !G.enemies.length && !G.spawnQ.length;
function startWave(early) {
  if (G.over) return;
  if (early && !waveCleared()) { floatText(MAP_W / 2, 90, 'Clear the wave first', '#e0645c', false); return; }
  G.lastInterest = Math.floor(G.gold * CONFIG.interestRate); G.gold += G.lastInterest;
  if (G.lastInterest > 0) floatText(MAP_W / 2, 90, 'Interest +' + fmt(G.lastInterest), '#f2c14e', true);
  G.round++; G.nextT = CONFIG.waveTime; Snd.wave(wavePlan(G.round).boss);
  for (const w of buildWave(G.round)) G.spawnQ.push({ at: G.time + w.t, type: w.type, round: G.round, col: w.col });
  saveGame();
}

// ---------------------------------------------------------------- INPUT
const toMap = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale }; };
const turretAt = (c, r) => G.turrets.find(t => t.c === c && t.r === r);
const canPlace = (c, r) => c >= 0 && r >= 0 && c < BCOLS && r < BROWS && !blockIsPath(c, r) && !turretAt(c, r);

cv.addEventListener('mousemove', e => { G.mouse = toMap(e); });
cv.addEventListener('mouseleave', () => { G.mouse = { x: -99, y: -99 }; });
cv.addEventListener('contextmenu', e => { e.preventDefault(); if (!panning || panning.moved < 5) { G.build = null; G.aim = null; } });
// A click or tap on the map at map point m. On a touch screen the first tap on a spot only shows the turret there (with its range),
// and a second tap on the same spot builds it; tapping a road or another turret leaves build mode.
let touchAt = 0;
function tapAt(m, keep, touch) {
  if (G.paused) return;
  const c = Math.floor(m.x / BCELL), r = Math.floor(m.y / BCELL);
  if (G.aim) { const type = G.aim; G.aim = null; castSpell(type, m); return; }
  if (G.build) {
    const cost = turretCost(G.build);
    if (touch) {
      if (!canPlace(c, r)) { G.build = null; G.pending = null; G.mouse = { x: -99, y: -99 }; G.sel = turretAt(c, r) || null; return; }
      if (G.pending !== c + ',' + r) { G.pending = c + ',' + r; G.mouse = { x: (c + .5) * BCELL, y: (r + .5) * BCELL }; return; }
      if (G.gold < cost) { floatText((c + .5) * BCELL, r * BCELL - 10, 'Not enough gold', '#e0645c', false); sfx('no'); return; }
    }
    if (buildAt(c, r)) {
      if (!keep) G.build = null;
      if (touch) { G.pending = null; G.mouse = { x: -99, y: -99 }; }
    }
  } else G.sel = turretAt(c, r) || null;
}
// Build the turret type in G.build on block (c, r) if the spot is free and you can afford it. Returns the new turret.
function buildAt(c, r) {
  const cost = turretCost(G.build);
  if (!canPlace(c, r) || G.gold < cost) return null;
  const t = makeTurret(G.build, c, r, cost);
  G.turrets.push(t); G.gold -= cost; G.sel = t; burst(t.x, t.y, '#c8b88a', 14, 90, .5, 2.4); sfx('place');
  return t;
}
// Touch: press a turret in the shop and slide it onto the map. The turret is shown a little above the finger so it stays
// visible, and it is built where you let go. A plain tap on the shop button picks it for tap-tap building instead.
let shopDrag = null;
function dragPoint(e) {
  const r = cv.getBoundingClientRect(), y = e.clientY - 48;
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null;
  return { x: (e.clientX - r.left - ox) / scale, y: (y - r.top - oy) / scale };
}
function initShopDrag() {
  $('grid').addEventListener('pointerdown', e => {
    const b = e.target.closest('.tbtn'); if (!b || e.pointerType === 'mouse' || G.paused) return;
    shopDrag = { k: b.dataset.k, x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
  });
  addEventListener('pointermove', e => {
    const d = shopDrag; if (!d || e.pointerId !== d.id) return;
    if (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) { d.on = true; G.build = d.k; G.sel = null; G.pending = null; sfx('pick'); if (MOBILE) updateUI(); }
    if (d.on) G.mouse = dragPoint(e) || { x: -99, y: -99 };
  });
  const end = e => {
    const d = shopDrag; if (!d || e.pointerId !== d.id) return;
    shopDrag = null; touchAt = performance.now();
    if (!d.on) { if (e.type === 'pointerup') act.build(d.k); return; }
    const m = e.type === 'pointerup' ? dragPoint(e) : null;
    if (m && !G.paused) {
      const c = Math.floor(m.x / BCELL), r = Math.floor(m.y / BCELL);
      if (!buildAt(c, r) && canPlace(c, r)) floatText((c + .5) * BCELL, r * BCELL - 10, 'Not enough gold', '#e0645c', false); sfx('no');
    }
    G.build = null; G.pending = null; G.mouse = { x: -99, y: -99 };
    if (MOBILE) updateUI();
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
}
cv.addEventListener('click', e => { if (performance.now() - touchAt < 700) return; tapAt(toMap(e), e.shiftKey, false); });   // finger taps are handled by the touch code further down
// Build keys: 1-9, 0, then - for the 11th turret. Shift + the same key casts that turret's spell.
const BUILD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'], BUILD_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus'];
const keyLabel = type => BUILD_KEYS[Object.keys(TURRET).indexOf(type)];
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (G.build || G.sel || G.aim) { G.build = null; G.sel = null; G.aim = null; } else act.menu(); }
  // Turret keys: A (or U) level up, Z X C V buy the 1st-4th special upgrade, S sells. Q fires the stun blast.
  // Ignored while a modifier is held, and on key auto-repeat so holding a key can't buy or sell twice.
  if (e.ctrlKey && !e.repeat && G.sel && !G.paused && (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'u')) { e.preventDefault(); act.levelup(10); }   // Ctrl + A: 10 levels (fewer if you can't afford them all)
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
    const k = e.key.toLowerCase();
    if (k === 'q') stunBlast();
    if (e.shiftKey && BUILD_CODES.includes(e.code)) castSpell(Object.keys(TURRET)[BUILD_CODES.indexOf(e.code)]);
    if (k === 'b' && G.sel && !G.paused) act.unlockSpell();
    if (k === 'm' && G.sel && !G.paused) act.milestone();
    if (G.sel && !G.paused) {
      if (k === 'a' || k === 'u') act.levelup();
      else if (k === 's') act.sell();
      else if ('zxcv'.includes(k) && k.length === 1) { const u = TURRET[G.sel.type].ups['zxcv'.indexOf(k)]; if (u) act.upgrade(u.id); }
    }
  }
  if (e.key === ' ') { e.preventDefault(); if (!G.paused) startWave(true); }
  const types = Object.keys(TURRET), i = e.shiftKey ? -1 : BUILD_KEYS.indexOf(e.key);
  if (i >= 0 && i < types.length) { G.build = types[i]; G.sel = null; }
});

function upAvailable(t, u) {
  if (u.excl && u.excl.some(x => t.lv[x] > 0)) return false;
  if (t.level < (u.minLv || 1)) return false;
  return true;
}

const act = {
  deselect: () => { G.sel = null; G.build = null; G.pending = null; sfx('tap'); },
  build: k => { G.build = G.build === k ? null : k; G.sel = null; G.pending = null; if (TOUCH) G.mouse = { x: -99, y: -99 }; sfx('pick'); if (MOBILE) updateUI(); },
  upgrade: id => {
    const t = G.sel, u = TURRET[t.type].ups.find(x => x.id === id), lvl = t.lv[id] || 0, c = upCost(t, u, lvl);
    if (lvl >= u.max || G.gold < c || !upAvailable(t, u)) return;
    G.gold -= c; t.spent += c; t.lv[id] = lvl + 1; recompute(t); burst(t.x, t.y - 10, '#f2c14e', 10, 80, .5, 2, -40); sfx('upgrade');
  },
  levelup: (n = 1) => {   // n levels, stopping early when the gold or the max level runs out
    const t = G.sel; if (!t) return;
    let bought = 0;
    while (bought < n && t.level < CONFIG.maxLevel && G.gold >= levelPrice(t)) { const c = levelPrice(t); G.gold -= c; t.spent += c; t.level++; bought++; }
    if (!bought) return; recompute(t); sfx(bought > 1 ? 'big' : 'upgrade');
    burst(t.x, t.y - 10, '#f2c14e', 16, 110, .6, 2.2, -50); G.fx.push({ x: t.x, y: t.y, r: 30, t: .4, max: .4, c: '#f2c14e' });
  },
  milestone: () => {
    const t = G.sel; if (!t || !mileAvail(t)) return;
    const c = mileCost(t); if (G.gold < c) return;
    G.gold -= c; t.spent += c; t.ms++; recompute(t); sfx('big');
    burst(t.x, t.y - 10, '#ffe066', 30, 150, .8, 2.6, -60); G.fx.push({ x: t.x, y: t.y, r: 44, t: .6, max: .6, c: '#ffe066' }); floatText(t.x, t.y - 34, 'x' + CONFIG.mileMul + ' DAMAGE', '#ffe066', true);
  },
  sell: () => { const t = G.sel; sfx('sell'); typeStat(t.type).sold += t.spent; G.gold += Math.floor(t.spent * CONFIG.sellRefund); G.turrets = G.turrets.filter(x => x !== t); G.sel = null; },
  mode: v => { G.sel.mode = v; },
  unlockSpell: () => {
    const t = G.sel; if (!t || !SPELLS[t.type]) return;
    const def = SPELLS[t.type], price = spellPrice(t.type);
    if (t.level < CONFIG.spellMinLevel || G.gold < price) return;
    if (def.unit) { if (t.sp) return; t.sp = { seq: ++G.spellSeq, cd: 0 }; }          // one use, bound to THIS turret
    else { if (G.spell[t.type]) return; G.spell[t.type] = { unlocked: true, cd: 0, active: 0 }; }
    G.gold -= price; t.spent += price; sfx('big');
    burst(t.x, t.y - 10, '#c58aff', 20, 120, .7, 2.4, -40);
  },
  cast: type => castSpell(type),
  stun: stunBlast,
  speed: v => { G.speed = v; },
  wave: () => startWave(true),
  menu: () => { G.paused = !G.paused; $('menu').classList.toggle('show', G.paused); },
  restart: () => { G.noSave = true; try { localStorage.removeItem(SAVE_KEY); } catch (e) {} location.reload(); },
  fullscreen: () => { try { const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); if (p && p.catch) p.catch(() => {}); } catch (e) {} },
};

// ---------------------------------------------------------------- PANEL
const fmt = n => n >= 1e18 ? (n / 1e18).toFixed(2) + 'Qi' : n >= 1e15 ? (n / 1e15).toFixed(2) + 'Qa' : n >= 1e12 ? (n / 1e12).toFixed(2) + 'T' : n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : Math.floor(n);
const row = (a, b, c = '') => `<div class="irow"><span>${a}</span><b>${b}</b>${c ? `<em>${c}</em>` : ''}</div>`;

// Phone layout: a top bar (stats and wave controls), the map, and beside or below it the shop, which a selected turret's
// upgrade panel replaces. Everything you use during a round fits on screen; nothing scrolls.
function initMobile() {
  const app = $('app'), mk = (tag, id, html = '') => { const e = document.createElement(tag); if (id) e.id = id; e.innerHTML = html; return e; };
  const top = mk('div', 'mtop', '<div class="mstats"><span>Lives <i data-m="lives"></i></span><span>Gold <i data-m="gold"></i> <i data-m="interest"></i></span><span>Round <i data-m="round"></i></span><span>Alive <i data-m="alive"></i></span></div>'
    + '<div class="mctl"><i data-m="prog"></i><i data-m="nextwave"></i><i data-m="stunBtn"></i><button id="mspeed">1x</button><i data-m="menuBtn"></i></div>');
  top.querySelectorAll('[data-m]').forEach(p => p.replaceWith($(p.dataset.m)));
  const side = mk('div', 'mside'); side.append($('spells'), $('grid'), mk('div', 'sheet'));
  app.prepend(top); app.append(side);
  $('mapWrap').append(mk('div', 'mhint'));
  // Start screen: phones only allow sound (and fullscreen) to start from a tap, so the game begins with one.
  const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone;
  const framed = (() => { try { return window.top !== window; } catch (e) { return true; } })();
  const tip = standalone ? '' : framed ? 'Tip: open the game\'s own link in Safari or Chrome for fullscreen and turning the phone sideways.'
    : 'Tip: use Share \u2192 Add to Home Screen (iPhone) or the \u22EE menu \u2192 Add to Home screen (Android) to play it fullscreen like an app.';
  const start = mk('div', 'mstart', `<h1>Turret Defence</h1><button id="mplay">TAP TO PLAY</button><p>Drag turrets from the shop onto the grass. Tap a turret to upgrade it.</p>${tip ? `<p class="dim">${tip}</p>` : ''}`);
  start.className = 'overlay show'; app.append(start); G.paused = true;
  $('mplay').onclick = () => {
    Snd.unlock(); start.remove(); G.paused = false; sfx('big');
    if (!standalone && !framed && document.documentElement.requestFullscreen ) act.fullscreen();   // Android: go fullscreen straight away
  };
  document.querySelectorAll('.volrow').forEach(r => $('menu').insertBefore(r, $('restartBtn')));   // sound settings live in the pause menu
  $('mspeed').onclick = () => { act.speed(G.speed === 1 ? 2 : G.speed === 2 ? 4 : 1); sfx('tap'); updateUI(); };
  for (const id of ['menuBtn', 'resumeBtn', 'muteBtn', 'musicBtn', 'meterShow', 'meterHide']) $(id).addEventListener('click', () => sfx('tap'));
  new ResizeObserver(() => resize()).observe($('mapWrap'));
}
// The upgrade panel for the selected turret on a phone: the same buttons as the computer's side panel, packed into a grid.
function sheetHTML(t) {
  if (!t) return '';
  const d = TURRET[t.type], s = t.s, maxed = t.level >= CONFIG.maxLevel, lc = maxed ? 0 : levelPrice(t);
  let h = `<div class="shead"><b style="color:${d.color}">${d.name}</b><span>Lv ${t.level}</span><span class="sst">DMG ${fmt(s.dmg)} · DPS ${fmt(dpsOf(s))} · Range ${Math.round(s.range)}</span><button class="sx" data-act="deselect">\u2715</button></div><div class="sgrid">`;
  h += `<button class="lvlup" data-act="levelup" ${maxed || G.gold < lc ? 'disabled' : ''}>${maxed ? 'MAX LEVEL' : 'UPGRADE<br><b>' + fmt(lc) + '</b>'}</button>`;
  if (!maxed) h += `<button class="lvlup" data-act="levelup10" ${G.gold < lc ? 'disabled' : ''}>+10 LEVELS</button>`;
  d.ups.forEach(u => {
    const lvl = t.lv[u.id] || 0, done = lvl >= u.max, ok = upAvailable(t, u), c = upCost(t, u, lvl);
    const lock = !ok ? (u.excl && u.excl.some(x => t.lv[x] > 0) ? 'locked' : 'Lv ' + u.minLv) : '';
    h += `<button class="up" data-act="upgrade" data-id="${u.id}" ${done || !ok || G.gold < c ? 'disabled' : ''}><span class="sn">${u.name}${u.max > 1 ? ` <i>${lvl}/${u.max}</i>` : ''}</span><b class="cost">${done ? 'MAX' : lock || fmt(c)}</b><small>${u.desc}</small></button>`;
  });
  const total = Math.floor(CONFIG.maxLevel / CONFIG.mileEvery), have = t.ms || 0;
  if (have < total) {
    const ok = mileAvail(t), c = mileCost(t);
    h += `<button class="up" data-act="milestone" ${ok && G.gold >= c ? '' : 'disabled'}><span class="sn">x${CONFIG.mileMul} damage <i>${have}/${total}</i></span><b class="cost">${ok ? fmt(c) : 'Lv ' + mileNeed(t)}</b><small>Milestone every ${CONFIG.mileEvery} levels</small></button>`;
  }
  const sd = SPELLS[t.type];
  if (sd) {
    const has = sd.unit ? !!t.sp : !!G.spell[t.type], price = spellPrice(t.type), lvOk = t.level >= CONFIG.spellMinLevel;
    h += has ? `<button class="up" disabled><span class="sn" style="color:${d.color}">${sd.name}</span><b class="cost">owned</b><small>${sd.desc}</small></button>`
             : `<button class="up" data-act="unlockSpell" ${lvOk && G.gold >= price ? '' : 'disabled'}><span class="sn">Spell: ${sd.name}</span><b class="cost">${lvOk ? fmt(price) : 'Lv ' + CONFIG.spellMinLevel}</b><small>${sd.desc}</small></button>`;
  }
  h += `<select id="modeSel">${['first', 'last', 'strong', 'close'].map(m => `<option value="${m}" ${t.mode === m ? 'selected' : ''}>Target ${m}</option>`).join('')}</select>`;
  return h + `<button class="sell" data-act="sell">Sell for ${fmt(Math.floor(t.spent * CONFIG.sellRefund))}</button></div>`;
}
let wasSel = false;
function updateMobile() {
  const sel = !!G.sel;
  if (sel !== wasSel) {   // switching between the shop and the upgrade panel: a short slide, in a box that never changes size
    wasSel = sel; document.documentElement.classList.toggle('selmode', sel);
    const box = $(sel ? 'sheet' : 'grid'); box.classList.remove('slidein'); void box.offsetWidth; box.classList.add('slidein');
  }
  $('mspeed').textContent = G.speed + 'x';
  const hint = $('mhint'), b = G.build && !(shopDrag && shopDrag.on) ? TURRET[G.build] : null;
  hint.textContent = b ? `${b.name}: tap grass, then tap the same spot again to build. Tap a road to cancel.` : !G.turrets.length && !G.build ? 'Drag a turret from the shop onto the grass' : '';
  hint.style.display = hint.textContent ? '' : 'none';
}

function initUI() {
  if (MOBILE) initMobile();
  if (TOUCH) initShopDrag();
  const grid = $('grid');
  Object.keys(TURRET).forEach((k, i) => {
    const b = document.createElement('button'); b.className = 'tbtn'; b.dataset.k = k;
    const icon = document.createElement('canvas'); icon.width = 120; icon.height = 144; icon.style.width = '60px'; icon.style.height = '72px';
    const ic = icon.getContext('2d'); ic.scale(2, 2); drawTurretArt(ic, k, 30, 48, { t: 1.2, angle: -.6 });
    b.append(icon);
    b.insertAdjacentHTML('beforeend', `<span class="price"></span>${K(`<span class="key">(${BUILD_KEYS[i]})</span>`)}`);
    b.onclick = () => { if (performance.now() - touchAt < 700) return; act.build(k); };   // finger taps are handled by initShopDrag
    if (!TOUCH) { b.onmouseenter = () => { G.hoverBuild = k; }; b.onmouseleave = () => { G.hoverBuild = null; }; }
    grid.append(b);
  });
  initVolume(); initMeter();
  if (TOUCH) {   // no keyboard: drop the key hints from the fixed buttons
    $('resumeBtn').textContent = 'Resume'; $('menuFs').textContent = 'Toggle fullscreen'; $('menuBtn').textContent = 'Menu'; $('fsBtn').innerHTML = '&#x26F6;';
    $('nextwave').innerHTML = MOBILE ? 'NEXT &#9654;' : 'NEXT WAVE &#9654;';
  }
  if (!document.documentElement.requestFullscreen) { $('fsBtn').style.display = 'none'; $('menuFs').style.display = 'none'; }   // iPhones can't go fullscreen
  $('nextwave').onclick = act.wave; $('stunBtn').onclick = act.stun;
  $('menuBtn').onclick = act.menu; $('fsBtn').onclick = act.fullscreen;
  document.querySelectorAll('[data-speed]').forEach(b => { b.onclick = () => act.speed(+b.dataset.speed); });
  $('resumeBtn').onclick = act.menu; $('restartBtn').onclick = act.restart; $('againBtn').onclick = act.restart; $('menuFs').onclick = act.fullscreen;
  for (const box of [$('info'), $('sheet')]) {
    if (!box) continue;
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
      const a = b.dataset.act; a === 'upgrade' ? act.upgrade(b.dataset.id) : a === 'levelup' ? act.levelup(e.ctrlKey ? 10 : 1) : a === 'levelup10' ? act.levelup(10) : act[a](); lastSig = '';
      if (MOBILE) updateUI();   // show the result at once
    });
    box.addEventListener('change', e => { if (e.target.id === 'modeSel') act.mode(e.target.value); });
  }
}

function initVolume() {
  const sl = $('vol'), mu = $('muteBtn');
  sl.value = Math.round(Snd.volume * 100);
  const show = () => { mu.textContent = Snd.muted || Snd.volume === 0 ? '\u{1F507}' : Snd.volume < .5 ? '\u{1F509}' : '\u{1F50A}'; };
  sl.oninput = () => { Snd.setVolume(sl.value / 100); if (Snd.muted && sl.value > 0) Snd.setMuted(false); show(); };
  mu.onclick = () => { Snd.setMuted(!Snd.muted); show(); };
  show();
  const ms = $('musicVol'), mb = $('musicBtn');   // music has its own volume and on/off, on top of the master volume
  ms.value = Math.round(Snd.musicVolume * 100);
  const showM = () => { mb.style.opacity = Snd.musicOn ? 1 : .4; };
  ms.oninput = () => { Snd.setMusicVolume(ms.value / 100); if (!Snd.musicOn && ms.value > 0) Snd.setMusicOn(true); showM(); };
  mb.onclick = () => { Snd.setMusicOn(!Snd.musicOn); showM(); };
  showM();
}

// ---------------------------------------------------------------- DAMAGE METER
const dpsNow = o => (o.acc || 0) / METER_TAU;
let meterAt = 0;
function initMeter() {
  const app = $('app'), setHidden = h => { app.classList.toggle('nometer', h); try { localStorage.setItem('td-meter-hidden', h ? '1' : '0'); } catch (e) {} resize(); };
  let hide = MOBILE; try { const v = localStorage.getItem('td-meter-hidden'); if (v !== null) hide = v === '1'; } catch (e) {}   // on a phone it starts hidden
  app.classList.toggle('nometer', hide);
  $('meterHide').onclick = () => setHidden(true); $('meterShow').onclick = () => setHidden(false);
  $('meterReset').onclick = () => { G.stats = {}; G.stunSrc.dmg = G.stunSrc.acc = 0; for (const t of G.turrets) { t.dmg = t.acc = t.peak = 0; } meterAt = 0; };
  $('mturrets').addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) { G.sel = G.turrets.find(t => t.id === +r.dataset.id) || G.sel; G.build = null; } });
}
function renderMeter() {
  if (document.getElementById('app').classList.contains('nometer')) return;
  const now = performance.now(); if (now - meterAt < 300) return; meterAt = now;
  // by type: lifetime damage, share of all damage, recent DPS and DPS per 1000 gold invested (a rough overtuning check)
  const own = {}; for (const t of G.turrets) { const o = own[t.type] || (own[t.type] = { n: 0, spent: 0 }); o.n++; o.spent += t.spent; }
  const keys = new Set([...Object.keys(G.stats), ...Object.keys(own)]);
  const rows = [...keys].map(k => { const st = G.stats[k] || { dmg: 0, acc: 0, sold: 0 }, o = own[k] || { n: 0, spent: 0 }; return { k, dmg: st.dmg, dps: dpsNow(st), n: o.n, invested: o.spent + (st.sold || 0) }; });
  rows.sort((a, b) => b.dmg - a.dmg);
  const total = rows.reduce((a, r) => a + r.dmg, 0) || 1, top = rows.length ? rows[0].dmg || 1 : 1;
  let h = '<div class="mcols"><span>Type</span><span>Total</span><span>Share</span><span>DPS</span><span>DPS/1k gold</span></div>';
  for (const r of rows) {
    const col = r.k === 'stun' ? '#f2c14e' : TURRET[r.k].color, name = r.k === 'stun' ? 'Stun blast' : TURRET[r.k].name + (r.n ? ' x' + r.n : '');
    h += `<div class="mrow"><div class="mbar" style="width:${100 * r.dmg / top}%;background:${col}"></div><span class="mname" style="color:${col}">${name}</span><span>${fmt(r.dmg)}</span><span>${Math.round(100 * r.dmg / total)}%</span><span>${fmt(r.dps)}</span><span>${r.invested > 0 ? fmt(r.dps / (r.invested / 1000)) : '-'}</span></div>`;
  }
  $('mtypes').innerHTML = h || '<div class="mnote">No turrets yet.</div>';
  const ts = [...G.turrets].sort((a, b) => b.dmg - a.dmg).slice(0, 12), tmax = ts.length ? ts[0].dmg || 1 : 1;
  let h2 = '<div class="mcols"><span>Turret</span><span>Total</span><span>DPS</span><span>Peak</span></div>';
  for (const t of ts) { const col = TURRET[t.type].color; h2 += `<div class="mrow${t === G.sel ? ' sel' : ''}" data-id="${t.id}"><div class="mbar" style="width:${100 * t.dmg / tmax}%;background:${col}"></div><span class="mname" style="color:${col}">${TURRET[t.type].name} L${t.level}</span><span>${fmt(t.dmg)}</span><span>${fmt(dpsNow(t))}</span><span>${fmt(t.peak)}</span></div>`; }
  $('mturrets').innerHTML = ts.length ? h2 : '';
}

// Milestone section: the one-time damage upgrade at every 25th level.
function milePanel(t) {
  const total = Math.floor(CONFIG.maxLevel / CONFIG.mileEvery), have = t.ms || 0;
  if (have >= total) return `<div class="sub">Milestones</div><div class="desc"><b>${have}/${total}</b> bought: this turret deals x${fmt(mileMulOf(t))} damage from them.</div>`;
  const ok = mileAvail(t), c = mileCost(t);
  return `<div class="sub">Milestones <small>${have}/${total}</small></div><button class="spellbuy" data-act="milestone" ${ok && G.gold >= c ? '' : 'disabled'}><b>x${CONFIG.mileMul} damage for this turret</b> <span class="cost">${ok ? fmt(c) : 'level ' + mileNeed(t)}</span> ${K('<kbd>M</kbd>')}<small>One-time upgrade at level ${mileNeed(t)}, then every ${CONFIG.mileEvery} levels. Levels after it cost x${CONFIG.mileMul} as much, since each adds that much more damage.</small></button>`;
}

// Spell section of a turret's panel: the unlock button, or a description once it's unlocked.
function spellPanel(t) {
  const def = SPELLS[t.type]; if (!def) return '';   // early turrets have no spell
  const key = keyLabel(t.type), price = spellPrice(t.type), col = TURRET[t.type].color;
  const rech = (def.dur ? 'Lasts ' + def.dur + 's, r' : 'R') + 'echarges in ' + def.cd + 's.';
  if (def.unit) {
    if (t.sp) {
      const owners = unitOwners(t.type), q = owners.indexOf(t) + 1;
      return `<div class="sub">Spell</div><div class="desc"><b style="color:${col}">${def.name}</b> ${K(`<kbd>\u21E7${key}</kbd>`)}<small class="block">This turret holds one use: #${q} of ${owners.length} in the queue (uses are spent in the order they were bought). ${t.sp.cd > 0 ? 'Recharging.' : 'Ready.'} ${def.desc} ${rech}</small></div>`;
    }
    const ok = t.level >= CONFIG.spellMinLevel && G.gold >= price;
    return `<div class="sub">Spell</div><button class="spellbuy" data-act="unlockSpell" ${ok ? '' : 'disabled'}><b>Unlock ${def.name} for THIS turret</b> <span class="cost">${fmt(price)}</span> ${K('<kbd>B</kbd>')}<small>${def.desc} ${rech} Needs this ${TURRET[t.type].name} at level ${CONFIG.spellMinLevel}.</small></button>`;
  }
  if (G.spell[t.type]) return `<div class="sub">Spell</div><div class="desc"><b style="color:${col}">${def.name}</b> ${K(`<kbd>\u21E7${key}</kbd>`)}<small class="block">${def.desc} ${rech}</small></div>`;
  const ok = t.level >= CONFIG.spellMinLevel && G.gold >= price;
  return `<div class="sub">Spell</div><button class="spellbuy" data-act="unlockSpell" ${ok ? '' : 'disabled'}><b>Unlock ${def.name}</b> <span class="cost">${fmt(price)}</span> ${K('<kbd>B</kbd>')}<small>${def.desc} ${rech} Needs a level ${CONFIG.spellMinLevel} ${TURRET[t.type].name}.</small></button>`;
}

// The spell bar under the turret grid: one button per spell you have. A per-turret spell (Inferno, Orbital) shows one pip per use:
// filled = ready, filling = recharging. The brighter pip is the one the next cast will use.
const spellBtns = {};
function renderSpellBar() {
  const bar = $('spells'), types = Object.keys(TURRET), present = new Set();
  for (const type of types) {
    const def = SPELLS[type]; if (!def) continue;
    const owners = def.unit ? unitOwners(type) : null, sp = def.unit ? null : G.spell[type];
    if (def.unit ? !owners.length : !sp) continue;
    present.add(type);
    let b = spellBtns[type];
    if (!b) {
      b = spellBtns[type] = document.createElement('button'); b.className = 'spell'; b.onclick = () => act.cast(type); b.title = def.desc;
      b.innerHTML = '<span class="sname"></span><span class="pips"></span>'; bar.append(b);
    }
    const key = BUILD_KEYS[types.indexOf(type)];
    let ready, p, label, pips = '';
    if (def.unit) {
      const nReady = owners.filter(o => o.sp.cd <= 0).length, nextCd = Math.min(...owners.map(o => o.sp.cd));
      ready = nReady > 0; p = ready ? 100 : 100 * (1 - nextCd / def.cd);
      label = def.name + K(' (\u21E7' + key + ')') + ' ' + nReady + '/' + owners.length;
      let first = true;
      for (const o of owners) { const r = o.sp.cd <= 0; pips += '<i class="pip' + (r ? ' ready' : '') + (r && first ? ' next' : '') + '" style="--f:' + Math.round(100 * (1 - Math.max(0, o.sp.cd) / def.cd)) + '%"></i>'; if (r) first = false; }
    } else {
      const total = def.cd + def.dur; ready = sp.cd <= 0; p = ready ? 100 : Math.max(0, Math.min(100, 100 * (1 - sp.cd / total)));
      label = (sp.active > 0 ? '\u25B6 ' : '') + def.name + K(' (\u21E7' + key + ')') + (ready ? '' : ' ' + Math.ceil(sp.cd) + 's');
    }
    b.style.setProperty('--c', TURRET[type].color); b.style.setProperty('--p', p + '%');
    b.classList.toggle('ready', ready); b.classList.toggle('active', !def.unit && sp.active > 0); b.disabled = !ready;
    b.firstChild.textContent = label; b.lastChild.innerHTML = pips;
  }
  for (const type of Object.keys(spellBtns)) if (!present.has(type)) { spellBtns[type].remove(); delete spellBtns[type]; }
  bar.classList.toggle('empty', !present.size);
}

let lastSig = '';
function renderInfo() {
  const t = G.sel, hb = !t && (G.hoverBuild || G.build);
  const sig = JSON.stringify([t && [t.type, t.level, t.lv, t.mode, t.spent, t.ms, mileAvail(t) && G.gold >= mileCost(t), t.level < CONFIG.maxLevel && G.gold >= levelPrice(t), !!G.spell[t.type], (t.sp ? [t.sp.cd > 0, unitOwners(t.type).indexOf(t)] : 0), SPELLS[t.type] ? G.gold >= spellPrice(t.type) : 0, TURRET[t.type].ups.map(u => G.gold >= upCost(t, u, t.lv[u.id] || 0))], hb]);
  if (sig === lastSig) {
    return;
  }
  lastSig = sig; let h = '';
  if (MOBILE) { $('sheet').innerHTML = sheetHTML(t); return; }
  if (t) {
    const d = TURRET[t.type], s = t.s, maxed = t.level >= CONFIG.maxLevel;
    const nx = maxed ? null : computeStats(t.type, t.level + 1, t.lv, t.ms), lc = maxed ? 0 : levelPrice(t);
    h += `<div class="title" style="color:${d.color}">${d.name} <small>Level ${t.level}/${CONFIG.maxLevel}</small></div>`
      + row('Damage', fmt(s.dmg), nx && '+' + fmt(nx.dmg - s.dmg)) + row('Range', Math.round(s.range), nx && '+' + Math.round(nx.range - s.range))
      + row('Rate', s.rate.toFixed(2) + '/s') + row('Targets', s.multi) + row('DPS', fmt(dpsOf(s)), nx && '+' + fmt(dpsOf(nx) - dpsOf(s)))
      + (s.splash ? row('Splash', Math.round(s.splash)) : '') + (s.poison ? row('Poison', fmt(s.poison) + '/s') : '') + (s.slow ? row('Slow', Math.round(s.slow * 100) + '%') : '')
      + (s.crit ? row('Crit', Math.round(s.crit * 100) + '%') : '') + (s.chain ? row('Chain', s.chain) : '')
      + `<div class="lvrow"><button class="lvlup" data-act="levelup" ${maxed || G.gold < lc ? 'disabled' : ''}>${maxed ? 'MAX LEVEL' : 'UPGRADE FOR ' + fmt(lc) + K(' (A)')}</button>${TOUCH && !maxed ? `<button class="lvlup x10" data-act="levelup10" ${G.gold < lc ? 'disabled' : ''}>+10</button>` : ''}</div>
         <div class="ctl"><select id="modeSel">${['first', 'last', 'strong', 'close'].map(m => `<option value="${m}" ${t.mode === m ? 'selected' : ''}>Target ${m}</option>`).join('')}</select>
         </div>${milePanel(t)}${spellPanel(t)}<div class="sub">Special upgrades</div><div class="ups">`;
    d.ups.forEach((u, ui) => {
      const lvl = t.lv[u.id] || 0, done = lvl >= u.max, ok = upAvailable(t, u), c = upCost(t, u, lvl);
      const lock = !ok ? (u.excl && u.excl.some(x => t.lv[x] > 0) ? 'locked' : 'level ' + u.minLv) : '';
      h += `<button class="up" data-act="upgrade" data-id="${u.id}" ${done || !ok || G.gold < c ? 'disabled' : ''}>
        <b>${K(`<kbd>${'ZXCV'[ui]}</kbd> `)}${u.name}</b>${u.max > 1 ? ` <i>${lvl}/${u.max}</i>` : ''}<span class="cost">${done ? 'MAX' : lock || fmt(c)}</span><small>${u.desc}</small></button>`;
    });
    h += `</div><button class="sell" data-act="sell">Sell for ${fmt(Math.floor(t.spent * CONFIG.sellRefund))}${K(' (S)')}</button>`;
  } else if (hb) {
    const d = TURRET[hb], s = d.base;
    h += `<div class="title" style="color:${d.color}">${d.name}</div>` + row('Price', fmt(turretCost(hb))) + row('Damage', fmt(s.dmg)) + row('Range', s.range) + row('Rate', s.rate + '/s') + row('DPS', fmt(dpsOf(s)))
      + `<div class="desc">${d.desc}</div><div class="desc dim">${CONFIG.maxLevel} levels + ${d.ups.length} special upgrades</div>`;
  } else if (TOUCH) h += `<div class="desc dim">Tap a turret above, then tap grass to see where it goes and tap the same spot again to build it. Tap a road to stop building. Tap a turret on the map to select it, then Upgrade to level it up: more damage and range (+10 buys ten levels). Milestones (x2 damage at every 25th level), special upgrades and selling are under its stats. Every turret also has a spell, unlocked from a level 100 turret. Pinch to zoom, drag with one finger to move around. Waves arrive on a timer; NEXT WAVE calls the next one early once the current wave is cleared. Every round pays 10% interest. The stun charges with kills.</div>`;
  else h += `<div class="desc dim">Pick a turret above (keys 1-9, 0, -), then click grass to build it. Click a turret, then Upgrade (A) to level it up: more damage and range. M buys its next milestone (x2 damage at every 25th level). Z X C V buy its special upgrades, S sells it. B unlocks its spell (every turret has one, but only from a level 100 turret, and it's expensive): spells are cast from the bar below the turrets (Shift + the turret's number). Shift-click keeps build mode. Right-click or Esc cancels. Mouse wheel zooms, right-drag pans, Home resets the view. Waves arrive on a timer; Space (or NEXT WAVE) calls the next one early once the current wave is cleared. Every round pays 10% interest. The stun (Q) charges with kills.</div>`;
  $('info').innerHTML = h;
}

// Wave timeline on the right edge: tiles scroll up past a fixed bar, and a wave spawns when the bar reaches the next tile.
const stripCv = $('strip'), sctx = stripCv.getContext('2d');
let stripP = 0;   // displayed (smoothed) timeline position: round + progress through the current wait
function resizeStrip() { const d = window.devicePixelRatio || 1; stripCv.width = stripCv.clientWidth * d; stripCv.height = stripCv.clientHeight * d; }
function drawStrip(dt) {
  const w = stripCv.clientWidth, h = stripCv.clientHeight, d = window.devicePixelRatio || 1; if (!w || !h) return;
  const total = G.round === 0 ? CONFIG.firstWaveDelay : CONFIG.waveTime;
  const P = G.round + Math.max(0, Math.min(1, 1 - G.nextT / total));
  stripP = Math.abs(P - stripP) > 2.5 ? P : stripP + (P - stripP) * Math.min(1, dt * 10);   // calling a wave early scrolls smoothly
  const tileH = h / 7, barY = h * .17, c = sctx;
  c.setTransform(d, 0, 0, d, 0, 0); c.fillStyle = '#0c0d0f'; c.fillRect(0, 0, w, h); c.textAlign = 'center';
  for (let k = Math.max(1, Math.floor(stripP) - 1); k <= Math.floor(stripP) + 9; k++) {
    const top = barY + (k - stripP) * tileH; if (top > h || top + tileH < 0) continue;
    const plan = wavePlan(k);
    c.fillStyle = plan.color; c.fillRect(0, top, w, tileH - 2);
    c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(0, top, w, 3);
    c.save(); c.translate(w / 2, top + tileH / 2 + 7); c.rotate(Math.PI / 2);
    let fs = 13; c.font = 'bold ' + fs + 'px system-ui'; while (c.measureText(plan.label).width > tileH - 34 && fs > 8) c.font = 'bold ' + (--fs) + 'px system-ui';
    c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.55)'; c.strokeText(plan.label, 0, 0); c.fillStyle = '#fff'; c.fillText(plan.label, 0, 0); c.restore();
    c.font = '10px system-ui'; c.fillStyle = 'rgba(255,255,255,.85)'; c.fillText(k, w / 2, top + 13);
    if (k <= G.round) { c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(0, top, w, tileH - 2); }   // already spawned
  }
  c.fillStyle = '#fff'; c.shadowColor = '#000'; c.shadowBlur = 4; c.fillRect(0, barY - 1.5, w, 3); c.shadowBlur = 0;
  c.fillStyle = '#f2c14e'; c.beginPath(); c.moveTo(0, barY - 6); c.lineTo(8, barY); c.lineTo(0, barY + 6); c.fill();
  c.beginPath(); c.moveTo(w, barY - 6); c.lineTo(w - 8, barY); c.lineTo(w, barY + 6); c.fill();
}

function updateUI() {
  $('lives').textContent = G.lives; $('gold').textContent = fmt(G.gold);
  $('interest').textContent = '+' + fmt(Math.floor(G.gold * CONFIG.interestRate));
  $('round').textContent = G.round;
  document.querySelectorAll('.tbtn').forEach(b => {
    const k = b.dataset.k, cost = turretCost(k);
    b.querySelector('.price').textContent = fmt(cost);
    b.classList.toggle('poor', G.gold < cost); b.classList.toggle('sel', G.build === k);
  });
  $('alive').textContent = G.enemies.length + G.spawnQ.length;
  const nw = $('nextwave'); nw.disabled = !waveCleared(); nw.title = waveCleared() ? 'Start the next round now (pays interest)' : 'Clear the current wave first';
  const total = G.round === 0 ? CONFIG.firstWaveDelay : CONFIG.waveTime;
  $('progfill').style.width = Math.max(0, Math.min(100, 100 * G.nextT / total)) + '%';
  $('progtxt').textContent = 'Next wave in ' + Math.max(0, Math.ceil(G.nextT)) + 's';
  const sb = $('stunBtn'), ready = G.charge >= CONFIG.stunKills, pc = 100 * G.charge / CONFIG.stunKills;
  sb.disabled = !ready; sb.textContent = ready ? 'STUN READY' + K(' (Q)') : 'Stun ' + G.charge + '/' + CONFIG.stunKills + K(' (Q)');
  sb.style.background = ready ? '' : `linear-gradient(90deg, #5b4aa8 ${pc}%, #3a3f48 ${pc}%)`;
  document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('on', +b.dataset.speed === G.speed));
  renderInfo(); renderMeter(); renderSpellBar();
  if (MOBILE) updateMobile();
}

// ---------------------------------------------------------------- DRAW
function rangeCircle(x, y, r) {
  if (r > 800) { ctx.fillStyle = 'rgba(235,215,40,.08)'; ctx.fillRect(0, 0, MAP_W, MAP_H); return; }
  ctx.fillStyle = 'rgba(235,215,40,.26)'; ctx.strokeStyle = 'rgba(255,240,90,.75)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.stroke();
}

// A burning enemy: flame tongues licking up its body (more stacks, more flames) and a faint warm glow.
function drawFlames(e) {
  const n = Math.min(5, e.burns.length), r = e.type.r * ES, cx = e.x, cy = hitY(e), t = G.time, count = 3 + n;
  const gl = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 1.7); gl.addColorStop(0, 'rgba(255,120,30,.30)'); gl.addColorStop(1, 'rgba(255,120,30,0)');
  ctx.fillStyle = gl; ctx.fillRect(cx - r * 1.7, cy - r * 1.7, r * 3.4, r * 3.4);
  for (let i = 0; i < count; i++) {
    const a = i / count * TAU + e.phase, ox = Math.cos(a) * r * .55, base = cy + r * .15 + Math.sin(a) * r * .3, w = r * .4;
    const h = r * (1.35 + .12 * n) * (.72 + .28 * Math.sin(t * 15 + i * 2.3)), g = ctx.createLinearGradient(0, base, 0, base - h);
    g.addColorStop(0, 'rgba(255,70,15,.95)'); g.addColorStop(.5, 'rgba(255,165,40,.85)'); g.addColorStop(1, 'rgba(255,240,140,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(cx + ox - w, base);
    ctx.quadraticCurveTo(cx + ox - w * .7, base - h * .55, cx + ox + Math.sin(t * 9 + i) * w * .4, base - h); ctx.quadraticCurveTo(cx + ox + w * .7, base - h * .55, cx + ox + w, base); ctx.closePath(); ctx.fill();
  }
}
// A zapped enemy: short electric arcs crackling over it.
function drawZap(e) {
  const r = e.type.r * ES, cx = e.x, cy = hitY(e), k = Math.min(1, e.zapT / .3);
  ctx.save(); ctx.lineJoin = 'round'; ctx.shadowColor = '#8ab4ff'; ctx.shadowBlur = 8;
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = 'rgba(255,248,170,' + k + ')'; ctx.lineWidth = 1.8; ctx.beginPath();
    let x = cx + (Math.random() - .5) * r, y = cy - r * 1.1; ctx.moveTo(x, y);
    for (let s = 0; s < 4; s++) { x += (Math.random() - .5) * r * .9; y += r * .55; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  ctx.restore();
}

const TS = 1.1 * (MOBILE ? 1.7 : 1), TY = -2 * BS;   // on a phone turrets are drawn bigger, to fill their 2x2 block   // turret sprite scale on the map, and a nudge so the pedestal sits inside its grass cell
function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = bgPat; ctx.fillRect(0, 0, cv.width / dpr, cv.height / dpr);
  ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(0, 0, cv.width / dpr, cv.height / dpr);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, ox * dpr, oy * dpr);
  ctx.drawImage(terrain, 0, 0, MAP_W, MAP_H);

  const m = G.mouse, mc = Math.floor(m.x / BCELL), mr = Math.floor(m.y / BCELL);
  if (G.sel) rangeCircle(G.sel.x, G.sel.y, G.sel.s.range);
  if (G.build) {   // show every cell you can build on
    ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 1;
    for (let c = 0; c < BCOLS; c++) for (let r = 0; r < BROWS; r++) if (canPlace(c, r)) ctx.strokeRect(c * BCELL + 1.5, r * BCELL + 1.5, BCELL - 3, BCELL - 3);
  }
  if (G.build && m.x > 0) {
    const ok = canPlace(mc, mr);
    ctx.fillStyle = ok ? 'rgba(255,255,255,.18)' : 'rgba(255,40,40,.3)'; ctx.fillRect(mc * BCELL, mr * BCELL, BCELL, BCELL);
    rangeCircle((mc + .5) * BCELL, (mr + .5) * BCELL, TURRET[G.build].base.range);
    ctx.globalAlpha = .7; drawTurretArt(ctx, G.build, (mc + .5) * BCELL, (mr + .5) * BCELL + TY, { t: G.time, angle: -.6, s: TS, lvl: 1 }); ctx.globalAlpha = 1;
  }

  const byY = (a, b) => a.y - b.y;
  for (const t of [...G.turrets].sort(byY)) {
    drawTurretArt(ctx, t.type, t.x, t.y + TY, { t: G.time, angle: t.angle, recoil: t.recoil, flash: t.flash, s: TS, lvl: t.level });
    { const sp = G.spell[t.type]; if (sp && sp.active > 0) { ctx.strokeStyle = TURRET[t.type].color; ctx.globalAlpha = .55 + .35 * Math.sin(G.time * 12); ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(t.x, t.y, 22, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; } }   // a spell is running on this turret
    const lv = t.level;
    if (lv > 1) { ctx.save(); ctx.translate(t.x, t.y); ctx.scale(BS, BS); ctx.fillStyle = '#1a1d22'; ctx.beginPath(); ctx.arc(13, 14, lv > 99 ? 9 : 7, 0, TAU); ctx.fill(); ctx.fillStyle = '#f2c14e'; ctx.font = 'bold ' + (lv > 99 ? 8 : 10) + 'px system-ui'; ctx.textAlign = 'center'; ctx.fillText(lv, 13, 17.5); ctx.restore(); }
    if (t === G.sel) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * BS; ctx.strokeRect(t.c * BCELL + 1, t.r * BCELL + 1, BCELL - 2, BCELL - 2); }
  }

  const drawEnemy = e => {
    drawEnemyArt(ctx, e);
    const r = e.type.r, w = Math.max(22, r * 2.6), y = e.y + e.yo * ES - r * 1.9 * ES - (e.type.boss ? 8 : 4);
    ctx.fillStyle = '#400'; ctx.fillRect(e.x - w / 2, y, w, 4);
    ctx.fillStyle = e.hp / e.maxhp > .4 ? '#5ec27a' : '#e0b84c'; ctx.fillRect(e.x - w / 2, y, w * Math.max(0, e.hp / e.maxhp), 4);
    ctx.strokeStyle = '#000a'; ctx.lineWidth = 1; ctx.strokeRect(e.x - w / 2, y, w, 4);
    if (e.slowT > 0) { ctx.strokeStyle = 'rgba(127,209,255,.8)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(e.x, hitY(e), r + 3, 0, TAU); ctx.stroke(); }
    if (e.burns && e.burns.length) drawFlames(e);
    if (e.zapT > 0) drawZap(e);
    if (e.stunT > 0) {   // frozen in place: a pulsing electric ring and orbiting sparks
      ctx.strokeStyle = 'rgba(255,225,74,' + (.55 + .4 * Math.sin(G.time * 20)) + ')'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(e.x, hitY(e), r * ES * 1.05, 0, TAU); ctx.stroke();
      ctx.fillStyle = '#fff6a8'; for (let i = 0; i < 4; i++) { const a = G.time * 9 + i * 1.57; ctx.beginPath(); ctx.arc(e.x + Math.cos(a) * r * ES * 1.05, hitY(e) + Math.sin(a) * r * ES * 1.05, 2.6, 0, TAU); ctx.fill(); }
    }
  };
  const air = G.enemies.filter(e => e.type.flying).sort(byY);
  for (const e of G.enemies.filter(e => !e.type.flying).sort(byY)) drawEnemy(e);

  for (const f of G.fx) {
    const k = f.t / f.max;
    if (f.thin) { ctx.globalAlpha = k * .8; ctx.strokeStyle = f.c; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1.05 - k * .25), 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; continue; }   // just an outline
    ctx.globalAlpha = k * .55; ctx.fillStyle = f.c; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1.1 - k * .3), 0, TAU); ctx.fill(); ctx.globalAlpha = k; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;
  }
  for (const p of G.proj) drawProjectile(ctx, p);
  for (const e of air) drawEnemy(e);

  for (const b of G.beams) {
    const k = b.t / b.max; ctx.lineCap = 'round';
    if (b.bolt) {   // lightning: a jagged line that flickers
      const dx = b.x2 - b.x1, dy = b.y2 - b.y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, segs = Math.max(4, Math.round(len / 16)), pts = [[b.x1, b.y1]];
      for (let i = 1; i < segs; i++) { const f = i / segs, off = (Math.random() - .5) * 18; pts.push([b.x1 + dx * f + nx * off, b.y1 + dy * f + ny * off]); }
      pts.push([b.x2, b.y2]); ctx.lineJoin = 'round';
      for (const [w, col] of [[b.w * 2.4, 'rgba(110,150,255,' + k * .55 + ')'], [b.w * .8, 'rgba(255,255,255,' + k + ')']]) { ctx.lineWidth = w; ctx.strokeStyle = col; ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); }
      ctx.lineCap = 'butt'; continue;
    }
    ctx.globalAlpha = k * .4; ctx.strokeStyle = b.c; ctx.lineWidth = b.w * 2; ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
    ctx.globalAlpha = k; ctx.strokeStyle = '#fff'; ctx.lineWidth = b.w * .4; ctx.stroke(); ctx.globalAlpha = 1; ctx.lineCap = 'butt';
  }
  if (G.aim) {   // aiming a comet: the blast circle follows the mouse
    const def = SPELLS[G.aim], m = G.mouse;
    ctx.strokeStyle = TURRET[G.aim].color; ctx.lineWidth = 2.5; ctx.setLineDash([10, 7]); ctx.beginPath(); ctx.arc(m.x, m.y, def.radius, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = TURRET[G.aim].color + '33'; ctx.fill(); ctx.beginPath(); ctx.moveTo(m.x - 10, m.y); ctx.lineTo(m.x + 10, m.y); ctx.moveTo(m.x, m.y - 10); ctx.lineTo(m.x, m.y + 10); ctx.stroke();
  }
  for (const c of G.comets) {   // a comet falling from the upper left, then the blast ring
    if (!c.hit) {
      const p = 1 - c.t / c.max, hx = c.x - 520 * (1 - p), hy = c.y - 760 * (1 - p), g = ctx.createLinearGradient(hx - 260 * (1 - p) - 60, hy - 380 * (1 - p) - 90, hx, hy);
      g.addColorStop(0, 'rgba(159,232,255,0)'); g.addColorStop(1, 'rgba(255,255,255,.9)');
      ctx.strokeStyle = g; ctx.lineWidth = 16; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(hx - 260 * (1 - p) - 60, hy - 380 * (1 - p) - 90); ctx.lineTo(hx, hy); ctx.stroke(); ctx.lineCap = 'butt';
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hx, hy, 14 + 8 * p, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(159,232,255,.5)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, TAU); ctx.stroke(); ctx.setLineDash([]);   // where it will land
    } else {
      const k = Math.min(1, -c.t / .6);
      ctx.globalAlpha = 1 - k; ctx.fillStyle = '#e8fbff'; ctx.beginPath(); ctx.arc(c.x, c.y, c.r * (.35 + .65 * k), 0, TAU); ctx.fill();
      ctx.strokeStyle = TURRET.comet.color; ctx.lineWidth = 8 * (1 - k) + 2; ctx.beginPath(); ctx.arc(c.x, c.y, c.r * (.5 + .9 * k), 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
    }
  }
  for (const l of G.lasers) {   // Orbital laser: a column of light from the sky, with a thin uplink from the turret that fired it
    const k = l.t / l.max, w = 20 * k + 3, top = -400;
    ctx.strokeStyle = 'rgba(255,242,168,' + .6 * k + ')'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(l.from.x, l.from.y - 14); ctx.lineTo(l.from.x, top); ctx.stroke();
    const g = ctx.createLinearGradient(l.x, top, l.x, l.y); g.addColorStop(0, 'rgba(255,242,168,0)'); g.addColorStop(.55, 'rgba(255,242,168,' + .55 * k + ')'); g.addColorStop(1, 'rgba(255,255,255,' + k + ')');
    ctx.fillStyle = g; ctx.fillRect(l.x - w, top, w * 2, l.y - top);
    ctx.fillStyle = 'rgba(255,255,255,' + k + ')'; ctx.fillRect(l.x - w * .28, top, w * .56, l.y - top);
    ctx.globalAlpha = k; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(l.x, l.y, 14 + 22 * (1 - k), 0, TAU); ctx.fill();
    ctx.strokeStyle = '#fff2a8'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(l.x, l.y, 26 + 70 * (1 - k), 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
  }
  for (const q of G.parts) { ctx.globalAlpha = Math.max(0, q.life / q.max); ctx.fillStyle = q.color; ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, TAU); ctx.fill(); }
  ctx.globalAlpha = 1; ctx.textAlign = 'center';
  for (const q of G.texts) {
    ctx.globalAlpha = Math.min(1, q.life / q.max * 1.6); ctx.font = `bold ${(q.big ? 22 : 13) * (MOBILE ? 1.8 : 1)}px system-ui`;
    ctx.lineWidth = 3; ctx.strokeStyle = '#000a'; ctx.strokeText(q.text, q.x, q.y); ctx.fillStyle = q.color; ctx.fillText(q.text, q.x, q.y);
  }
  ctx.globalAlpha = 1;
  if (G.shock) {   // stun blast: expanding ring from the middle plus a quick white flash
    const k = 1 - G.shock.t / G.shock.max;
    ctx.strokeStyle = `rgba(255,225,74,${1 - k})`; ctx.lineWidth = 14 * (1 - k) + 2; ctx.beginPath(); ctx.arc(MAP_W / 2, MAP_H / 2, k * MAP_H, 0, TAU); ctx.stroke();
    ctx.fillStyle = `rgba(255,255,255,${.35 * (1 - k) * (1 - k)})`; ctx.fillRect(0, 0, MAP_W, MAP_H);
  }
  if (G.hurt > 0) { const g = ctx.createRadialGradient(MAP_W / 2, MAP_H / 2, MAP_H * .35, MAP_W / 2, MAP_H / 2, MAP_W * .6); g.addColorStop(0, 'rgba(255,0,0,0)'); g.addColorStop(1, `rgba(255,0,0,${G.hurt})`); ctx.fillStyle = g; ctx.fillRect(0, 0, MAP_W, MAP_H); }
}

// ---------------------------------------------------------------- LOOP
// The canvas fills the whole area; the map is centred in it and scaled to fit. Spare space is filled with grass.
// Camera: wheel zooms towards the cursor, right-drag pans, Home resets. cam = map point shown at the screen centre.
const MAXZOOM = MOBILE ? 5 : 3.5;
let ox = 0, oy = 0, bgPat = null, fit = 1, zoom = 1, cam = { x: MAP_W / 2, y: MAP_H / 2 }, cw = 0, ch = 0, panning = null;
function applyCam() {
  scale = fit * zoom;
  const hw = cw / 2 / scale, hh = ch / 2 / scale;   // half the visible map area
  cam.x = MAP_W * scale <= cw ? MAP_W / 2 : Math.max(hw, Math.min(MAP_W - hw, cam.x));
  cam.y = MAP_H * scale <= ch ? MAP_H / 2 : Math.max(hh, Math.min(MAP_H - hh, cam.y));
  ox = cw / 2 - cam.x * scale; oy = ch / 2 - cam.y * scale;
}
function resize() {
  const wrap = $('mapWrap'); dpr = window.devicePixelRatio || 1;
  cw = wrap.clientWidth; ch = wrap.clientHeight;
  fit = Math.min(cw / MAP_W, ch / MAP_H); applyCam(); resizeStrip();
  cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
}
addEventListener('resize', resize);
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, mx = (sx - ox) / scale, my = (sy - oy) / scale;
  zoom = Math.max(1, Math.min(MAXZOOM, zoom * Math.pow(1.0015, -e.deltaY)));
  scale = fit * zoom; cam.x = mx - (sx - cw / 2) / scale; cam.y = my - (sy - ch / 2) / scale; applyCam();
}, { passive: false });
cv.addEventListener('mousedown', e => { if (e.button === 2) panning = { x: e.clientX, y: e.clientY, moved: 0 }; });
addEventListener('mousemove', e => {
  if (!panning) return;
  const dx = e.clientX - panning.x, dy = e.clientY - panning.y; panning.x = e.clientX; panning.y = e.clientY; panning.moved += Math.abs(dx) + Math.abs(dy);
  cam.x -= dx / scale; cam.y -= dy / scale; applyCam();
});
addEventListener('mouseup', e => { if (e.button === 2) setTimeout(() => { panning = null; }, 60); });
addEventListener('keydown', e => { if (e.key === 'Home') { zoom = 1; cam = { x: MAP_W / 2, y: MAP_H / 2 }; applyCam(); } });
addEventListener('beforeunload', saveGame);
addEventListener('pagehide', saveGame);   // phones often close a tab without beforeunload
document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });

// Touch: one finger taps (see tapAt) or drags the view, two fingers pinch to zoom around the point between them.
const fingers = new Map(); let pinch = null, drag = null;
const midOf = () => { const [a, b] = [...fingers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
cv.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  e.preventDefault(); touchAt = performance.now();
  try { cv.setPointerCapture(e.pointerId); } catch (err) {}
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 1) drag = { x: e.clientX, y: e.clientY, moved: 0 };
  if (fingers.size === 2) {
    const r = cv.getBoundingClientRect(), md = midOf();
    pinch = { d: md.d, zoom, mx: (md.x - r.left - ox) / scale, my: (md.y - r.top - oy) / scale }; drag = null;
  }
});
cv.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && fingers.size >= 2) {
    const r = cv.getBoundingClientRect(), md = midOf();
    zoom = Math.max(1, Math.min(MAXZOOM, pinch.zoom * md.d / pinch.d)); scale = fit * zoom;
    cam.x = pinch.mx - (md.x - r.left - cw / 2) / scale; cam.y = pinch.my - (md.y - r.top - ch / 2) / scale; applyCam();
  } else if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.moved > 12) { cam.x -= dx / scale; cam.y -= dy / scale; applyCam(); }
  }
});
const fingerUp = e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.delete(e.pointerId); touchAt = performance.now();
  if (e.type === 'pointerup' && drag && !pinch && fingers.size === 0 && drag.moved <= 12) { tapAt(toMap(e), false, true); if (MOBILE) updateUI(); }
  if (fingers.size < 2) pinch = null;
  if (fingers.size === 0) drag = null;
};
cv.addEventListener('pointerup', fingerUp); cv.addEventListener('pointercancel', fingerUp);

let last = performance.now(), acc = 0, uiT = 0, saveT = 0;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  acc += dt * G.speed;
  while (acc >= 1 / 60) { update(1 / 60); acc -= 1 / 60; }
  uiT += dt; if (uiT > .12) { uiT = 0; updateUI(); }
  saveT += dt; if (saveT > 2) { saveT = 0; saveGame(); }
  draw(); drawStrip(dt); requestAnimationFrame(frame);
}

newGame(loadSave());
terrain = buildTerrain();
{ const tile = document.createElement('canvas'); tile.width = 512; tile.height = 128;   // plain grass from the bottom-left of the map
  tile.getContext('2d').drawImage(terrain, 0, MAP_H * 2 - 128, 512, 128, 0, 0, 512, 128); bgPat = ctx.createPattern(tile, 'repeat'); }
initUI(); resize(); updateUI(); requestAnimationFrame(frame);
