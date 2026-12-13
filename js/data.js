// Game data: config, map, enemies, waves, turrets. Tweak balance here.

const CONFIG = {
  startGold: 250,
  startLives: 25,
  interestRate: 0.10,                 // fraction of banked gold paid each round when the wave timer runs out (uncapped)
  hpGrowth: 1.11,                     // enemy hp multiplier per round
  // Extra enemy hp in the early game, on top of hpGrowth: [round, multiplier], straight lines between points (log scale), and 1x after
  // the last point. Without it a cheap defence holds the early rounds so easily that banking everything is the only sensible play
  // (10% interest on a bank beats building). The peak sits at rounds 20-40, which were the softest stretch: a bot spending everything
  // saw enemies reach only 4-6% of the route there. Raise it further and a narrow band is reached where every bot, careful or not, dies
  // around round 35-55; this value sits just short of that. It fades out by round 90,
  // so the late game is exactly the plain exponential.
  earlyBoost: [[1, 1], [8, 1.41], [14, 3.29], [20, 10.3], [30, 25.3], [40, 20], [50, 10.3], [60, 5.1], [75, 2.46], [90, 1]],
  bossLeakLives: 5,                   // lives lost when a boss gets through (normal enemies cost 1)
  packHp: 1.25,                       // extra hp on every normal (non-boss) enemy, all rounds
  airHpBonus: 0,                     // air enemies get up to (1 + this)x extra hp on top of normal hp growth (0 = none)...
  airHpRamp: 40,                      // ...reached gradually between round 10 and round 10 + this, so early flyers stay gentle
  killGoldMul: 2.5,                   // multiplies every enemy's base gold
  killGoldGrowth: 0.06,               // kill gold +6% of base per round...
  killGoldExp: 0.2,                   // ...times enemy hp growth to this power, so income keeps pace with enemy hp (0 = ignore hp growth)
  maxLevel: 200,                      // turret levels (one Upgrade button). Reaching spellMinLevel unlocks the turret's spell.
  levelSoft: 10,                      // up to this level every level is a flat +75% damage (x1.75) and costs x1.7 the one before...
  levelDmg: 1.75,                     // damage multiplier per level up to levelSoft
  levelTail: 1.7,                     // ...after it the gain per level shrinks as 75% x (levelSoft / level)^this: level 20 -> 21 is +21%, 50 -> 51 +4.7%, 100 -> 101 +1.5%, 199 -> 200 +0.5%
  levelEffFade: 0.34,                 // and each level is priced so its damage per gold fades slowly: x(levelSoft / level)^this. At level 200 a level-up still gives
                                      // about half the damage per gold of level 10, i.e. it stays a sane buy compared with a new copy of the same turret
  levelRange: 0.08,                   // +8% of base range per level up to levelSoft, then no more
  levelRangeLate: 0,                  // range stops growing at levelSoft
  levelCostBase: 0.6,                 // first upgrade costs this fraction of the turret's price
  levelCostGrowth: 1.7,               // each further level up to levelSoft costs this much more
  mileEvery: 25,                      // MILESTONES: a one-time upgrade at every 25th level of a turret (25, 50, ... 200) that multiplies THAT turret's damage...
  mileMul: 2,                         // ...by this (+100%).
  mileShare: 0.75,                    // A milestone costs this share of what the same extra damage would cost in fresh copies of the turret (price x damage multiplier of
                                      // its level x the milestones it already has); the levels after it cost x mileMul as much, because each now adds that much more damage.
                                      // That keeps damage per gold flat (~1.3x a plain turret's) however many milestones you take, so the tier ladder still holds.
  levelValueCap: 0.67,                // special upgrades are priced from the turret's level value, but never above price x damage multiplier x this
  sellRefund: 0.7,
  spellUnitShare: 0.3,                // a per-turret spell (Inferno, Orbital, Comet) costs this share of a fully levelled turret, for EACH turret
  spellCostShare: 1,                  // a spell costs this share of what it takes to fully level a turret of its type (price + all level-ups), once
  spellMinLevel: 100,                  // the turret you buy it from must be at least this level: max level
  multiShare: 0.8,                    // a special upgrade that adds dps costs this share of the turret's level value x the fraction of its dps it adds
  specialGrowth: 1.25,                // each further level of the same dps special costs 25% more (never cheaper)
  waveSize: 20,                       // enemies per wave, the same every round: waves get stronger, not bigger
  airWaveSize: 10,                    // air waves have fewer, tougher enemies (they cross a thin slice of turret coverage)
  waveTime: 40,                       // seconds between waves; the next one spawns even if the last isn't dead
  firstWaveDelay: 25,
  maxSlow: 0.5,                       // no combination of frost turrets can slow an enemy by more than this
  stunHit: 0.45,                      // seconds an enemy is frozen by a stun-chance proc (Flash freeze, Shockwave, Static shock)
  stunImmune: 4,                      // after a proc the enemy can't be stunned again for this long, so stun can't be chained
  stunKills: 30,                      // enemy kills needed to charge the stun blast
  stunTime: 2.5,                      // seconds everything on the map is stunned (bosses: half)
  stunDmg: 0.25,                      // fraction of max hp dealt to every enemy
  stunDmgBoss: 0.12,                  // same for bosses: a smaller share, but of a far bigger hp pool
};

// Level tables, indexed by level (1-based): dmg = damage multiplier, range = range multiplier, cost = price of level n -> n+1 as a
// share of the turret's price. Up to levelSoft every level is x1.75 damage for x1.7 the cost; after that the gain per level fades (1.5% at
// level 100, 0.5% at 200) while each level is priced to keep a decent damage per gold, so a high level is a slow, steady sink rather than a wall.
// The ladder stays intact: even a level 200 Archer delivers far less damage per gold than a fresh Tesla (tools/bench-main.js prints it).
const LVL = (() => {
  const C = CONFIG, dmg = [0, 1], range = [0, 1], cost = [0, C.levelCostBase];
  for (let L = 2; L <= C.maxLevel + 1; L++) dmg[L] = dmg[L - 1] * (L <= C.levelSoft ? C.levelDmg : 1 + (C.levelDmg - 1) * Math.pow(C.levelSoft / L, C.levelTail));
  for (let L = 2; L <= C.levelSoft; L++) cost[L] = cost[L - 1] * C.levelCostGrowth;
  const eff0 = (dmg[C.levelSoft + 1] - dmg[C.levelSoft]) / cost[C.levelSoft];   // damage gained per gold (in turret prices) at the last "soft" level
  for (let L = C.levelSoft + 1; L <= C.maxLevel; L++) cost[L] = (dmg[L + 1] - dmg[L]) / (eff0 * Math.pow(C.levelSoft / L, C.levelEffFade));
  for (let L = 2; L <= C.maxLevel; L++) range[L] = L <= C.levelSoft ? 1 + C.levelRange * (L - 1) : 1 + C.levelRange * (C.levelSoft - 1) + C.levelRangeLate * (L - C.levelSoft);
  return { dmg, range, cost };
})();

// ---------------------------------------------------------------- MAP
// Logical map size. The canvas is scaled to fit the window, so this never changes.
const CELL = 32, COLS = 38, ROWS = 42, MAP_W = COLS * CELL, MAP_H = ROWS * CELL;

// Serpentine route: LANES lanes, each 2 cells wide, with 2 rows of grass (turret space) between them.
const LANES = 10, LANE_X0 = 3, LANE_X1 = COLS - 3;
const WP = (() => {
  const pts = [];
  for (let i = 0; i < LANES; i++) {
    const y = 3 + 4 * i, ltr = i % 2 === 0, a = ltr ? LANE_X0 : LANE_X1, b = ltr ? LANE_X1 : LANE_X0;
    if (i === 0) pts.push([-2, y], [b, y]); else pts.push([a, y], [b, y]);
  }
  pts.push([-2, 3 + 4 * (LANES - 1)]);
  return pts.map(([c, r]) => ({ x: c * CELL, y: r * CELL }));
})();

function makeRoute(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i-1] + Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y));
  return { pts, cum, len: cum[cum.length - 1] };
}
// Returns position plus the unit direction of the segment (used for facing and lateral offsets).
function posAt(route, d) {
  const { pts, cum } = route;
  let i = 1;
  while (i < pts.length - 1 && cum[i] < d) i++;
  const a = pts[i-1], b = pts[i], seg = cum[i] - cum[i-1];
  const t = Math.max(0, Math.min(1, (d - cum[i-1]) / seg));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: (b.x - a.x) / seg, dy: (b.y - a.y) / seg };
}
const GROUND_ROUTE = makeRoute(WP);
// Airborne enemies ignore the path and fly a straight line from the top edge to the bottom edge. `col` (0..1) picks the
// column; buildWave gives each air wave evenly spaced columns so turrets anywhere on the map get a fair share.
const airRoute = (col = Math.random()) => { const x = 50 + col * (MAP_W - 100); return makeRoute([{ x, y: -50 }, { x, y: MAP_H + 50 }]); };

function distToSeg(px, py, a, b) {
  const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy;
  const t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / l2));
  return Math.hypot(px - (a.x + vx * t), py - (a.y + vy * t));
}
const pathCells = new Set();
for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
  const cx = (c + .5) * CELL, cy = (r + .5) * CELL;
  for (let i = 1; i < WP.length; i++) if (distToSeg(cx, cy, WP[i-1], WP[i]) <= CELL) { pathCells.add(c + ',' + r); break; }
}

// Build grid. On a computer every 32px cell takes a turret. On a phone the cells would be too small to tap, so turrets go on
// 2x2 blocks instead: one turret fills the grass strip between two roads (roads and strips line up with the blocks exactly).
// Add ?mobile to the address to try the phone version on a computer.
const MOBILE = (() => { try { return /[?&]mobile/.test(location.search) || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height, innerWidth, innerHeight) < 600); } catch (e) { return false; } })();
const BS = MOBILE ? 2 : 1, BCELL = CELL * BS, BCOLS = COLS / BS, BROWS = ROWS / BS;
const blockIsPath = (c, r) => { for (let i = 0; i < BS; i++) for (let j = 0; j < BS; j++) if (pathCells.has((c * BS + i) + ',' + (r * BS + j))) return true; return false; };

// ---------------------------------------------------------------- ENEMIES
// noSlow / noPoison are the "immune" flavours. Flying ones need anti-air. `art` reuses another enemy's drawing.
// Ground speeds are high because the route is long; air speeds are low because the air route is a short straight line
// (roughly 8x shorter). The rule for every wave type: the damage per second a turret needs to stop it is about hp x count / crossing
// time, and that should come out about equal. A flyer crosses in ~34s against ~146s for a ground enemy, so it gets LESS hp, not more
// (it once had 5x a grunt's hp, which made air waves ~11x harder than ground waves). Bosses ask for ~1.6x a normal wave.
const ENEMY = {
  grunt:        { name:'Grunt',      hp:30,   speed:80,  gold:4,   r:10, color:'#c9a66b' },
  runner:       { name:'Runner',     hp:13,   speed:180, gold:4,   r:8,  color:'#f0a35e' },
  tank:         { name:'Tank',       hp:100,  speed:50, gold:4,   r:14, color:'#8a6fb5' },
  flyer:        { name:'Swiftwing',  hp:36,   speed:42,  gold:8,   r:10, color:'#6fc3e8', flying:true },
  flyerHeavy:   { name:'Heavywing',  hp:82,   speed:24,  gold:12,   r:15, color:'#5f86c4', flying:true, art:'flyer' },
  stoneback:    { name:'Stoneback',  hp:37,   speed:60,  gold:4,   r:12, color:'#a89b84', noSlow:true },
  nullbug:      { name:'Nullbug',    hp:32,   speed:72,  gold:4,   r:11, color:'#7bd88f', noPoison:true },
  // bosses: one per flavour, rotated every 10 rounds
  boss:         { name:'BOSS',          hp:1600, speed:48,  gold:120, r:22, color:'#e0645c', boss:true },
  bossFast:     { name:'Fast BOSS',     hp:620,  speed:125, gold:120, r:22, color:'#ff8a3d', boss:true, art:'runner' },
  bossAir:      { name:'Air BOSS',      hp:300, speed:24,  gold:120, r:22, color:'#6fa8ff', boss:true, art:'flyer', flying:true },
  bossNoPoison: { name:'No-poison BOSS',hp:1400, speed:55,  gold:120, r:22, color:'#5fe08a', boss:true, art:'nullbug', noPoison:true },
  bossNoSlow:   { name:'No-slow BOSS',  hp:1300, speed:52,  gold:120, r:22, color:'#b8a37d', boss:true, art:'stoneback', noSlow:true },
};
for (const k in ENEMY) ENEMY[k].key = k;

// ---------------------------------------------------------------- WAVES
// Waves are deterministic so the strip on the right can preview what's coming.
// Each round's main enemy is the unlocked type that was used longest ago (never the same as the previous round),
// which gives a steady rotation. Every 10th round also has a boss; the boss flavour rotates through BOSS_ROT.
const UNLOCK = { grunt:1, runner:2, flyer:4, tank:6, stoneback:8, nullbug:10, flyerHeavy:12 };
const BOSS_ROT = ['boss', 'bossFast', 'bossAir', 'bossNoPoison', 'bossNoSlow'];
const GAP = { grunt:.45, runner:.2, tank:.72, flyer:1.2, flyerHeavy:1.8, stoneback:.6, nullbug:.5 };   // x speed = ~36px between ground enemies
const WAVE_LABEL = { grunt:'Normal', runner:'Fast', flyer:'Fast air', flyerHeavy:'Strong air', tank:'Strong', stoneback:'No slow', nullbug:'No poison' };
const BOSS_LABEL = { boss:'Boss', bossFast:'Fast boss', bossAir:'Air boss', bossNoPoison:'No poison boss', bossNoSlow:'No slow boss' };
const WAVE_COLOR = { grunt:'#8d8a82', runner:'#e8c43a', flyer:'#4aa8e0', flyerHeavy:'#3a6fc0', tank:'#d9772b', stoneback:'#3fa04a', nullbug:'#9b59c9', boss:'#d8433b' };

function earlyBoost(r) {
  const K = CONFIG.earlyBoost; if (r <= K[0][0]) return K[0][1]; if (r >= K[K.length - 1][0]) return K[K.length - 1][1];
  let i = 1; while (r > K[i][0]) i++;
  const a = K[i - 1], b = K[i];
  return Math.exp(Math.log(a[1]) + (Math.log(b[1]) - Math.log(a[1])) * (r - a[0]) / (b[0] - a[0]));
}
const hpMul = r => Math.pow(CONFIG.hpGrowth, r - 1) * earlyBoost(r);
const airHpMul = r => 1 + CONFIG.airHpBonus * Math.min(1, Math.max(0, (r - 10) / CONFIG.airHpRamp));

const WAVE_SEQ = [null], lastUsed = {};
function primaryFor(n) {
  while (WAVE_SEQ.length <= n) {
    const k = WAVE_SEQ.length, prev = WAVE_SEQ[k - 1];
    const pool = Object.keys(UNLOCK).filter(t => UNLOCK[t] <= k);
    let pick = pool.find(t => UNLOCK[t] === k);   // a newly unlocked type always debuts on its unlock round
    if (!pick) pick = pool.filter(t => t !== prev).reduce((a, b) => (lastUsed[b] || 0) < (lastUsed[a] || 0) ? b : a);
    lastUsed[pick] = k; WAVE_SEQ.push(pick);
  }
  return WAVE_SEQ[n];
}

function wavePlan(n) {
  const primary = primaryFor(n), boss = n % 10 === 0, bossType = BOSS_ROT[(n / 10 - 1) % BOSS_ROT.length];
  return { n, primary, boss, bossType, label: boss ? BOSS_LABEL[bossType] : WAVE_LABEL[primary], color: boss ? WAVE_COLOR.boss : WAVE_COLOR[primary] };
}

function buildWave(n) {
  const plan = wavePlan(n);
  const flying = !!ENEMY[plan.primary].flying;
  const count = plan.boss ? 0 : flying ? CONFIG.airWaveSize : CONFIG.waveSize;   // a boss wave is the boss alone, no escorts
  const list = []; let t = 0;
  for (let i = 0; i < count; i++) { t += GAP[plan.primary] * (flying ? .5 + Math.random() : 1); list.push({ t, type: plan.primary }); }   // air arrivals are irregular
  if (plan.boss) list.push({ t: 1, type: plan.bossType });
  // air enemies: the map width is cut into N equal slices and each enemy gets a random spot inside its own slice, so the wave
  // is random but always evenly spread. The slices are dealt out in shuffled order, so arrivals never form diagonal lines.
  const air = list.filter(w => ENEMY[w.type].flying), N = air.length;
  if (N) {
    const slots = Array.from({ length: N }, (_, i) => i);
    for (let i = N - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [slots[i], slots[j]] = [slots[j], slots[i]]; }
    air.forEach((w, k) => { w.col = (slots[k] + Math.random()) / N; });
  }
  return list;
}

// ---------------------------------------------------------------- TURRETS
// Every turret has LEVELS (one Upgrade button, like Duels Defence). Level n raises damage by CONFIG.levelDmg^(n-1) and range by
// CONFIG.levelRange per level. Upgrading level n -> n+1 costs  turretCost * levelCostBase * levelCostGrowth^(n-1).
// On top of that each turret has SPECIAL upgrades (extra projectiles, crits, bigger splash, ...) that unlock at a minimum level.
// A special's price is  turretCost * factor * growth^(its level), so prices stay in proportion to the turret they belong to.
// Run tools/economy.js to print the resulting numbers.
const special = (id, name, desc, max, factor, growth, minLv, apply, extra = {}) => ({ id, name, desc, max, cost: factor, growth, minLv, apply, ...extra });

const TURRET = {
  gun: {
    name:'Archer', cost:50, color:'#e8d36a', desc:'Cheap all-rounder. Hits air + ground.', pspeed:800,
    base:{ dmg:8, range:225, rate:3, air:true, ground:true, multi:1, crit:0, critMul:2, splash:0 },
    ups:[
      special('crit',  'Critical hits', '+6% crit chance, crits do more / level', 5, 1.8, 1.5, 2, (s, l) => { s.crit += .06 * l; s.critMul = 2 + .25 * l; }, { value:true }),
      special('twin',  'Extra arrows',  'Shoot +1 target at once / level',        3, 4,   1.9, 4, (s, l) => { s.multi += l; }, { value:true }),
      special('snipe', 'Sniper bolts',  'x1.5 range, x2.2 dmg, slower. Excludes Rapid fire', 1, 7, 1, 5, (s) => { s.range *= 1.5; s.dmg *= 2.2; s.rate *= .6; }, { value:true, excl:['gatling'] }),
      special('gatling','Rapid fire',   'x1.9 fire rate, -30% dmg. Excludes Sniper',        1, 7, 1, 5, (s) => { s.rate *= 1.9; s.dmg *= .7; }, { value:true, excl:['snipe'] }),
    ] },
  cannon: {
    name:'Cannon', cost:120, color:'#e08a5e', desc:'Splash damage. Ground only.', pspeed:600,
    base:{ dmg:29, range:255, rate:.8, air:false, ground:true, multi:1, crit:0, critMul:2, splash:90 },
    ups:[
      special('blast', 'Blast radius', '+12% splash radius / level', 6, .67, 1.45, 2, (s, l) => { s.splash *= 1 + .12 * l; }),
      special('crack', 'Armor crack',  'Hit targets take +8% dmg / level for 3s', 5, 1, 1.5, 3, (s, l) => { s.vuln = .08 * l; }),
      special('shock', 'Shockwave',    '5% stun chance / level (0.45s, then immune for 4s; not vs no-slow)', 5, 1.25, 1.5, 4, (s, l) => { s.stun = .05 * l; }),
    ] },
  frost: {
    name:'Frost', cost:80, color:'#7fd1ff', desc:'Slows everything in an area. A defence without slows or stuns does not get far. Stoneback + No-slow bosses are immune.', pspeed:650,
    base:{ dmg:2, range:225, rate:1.5, air:true, ground:true, multi:1, crit:0, critMul:2, splash:70, slow:.35, slowDur:3 },
    ups:[
      special('chill', 'Deep chill',  '+5% slow / level (max 50%)', 6, .9, 1.45, 2, (s, l) => { s.slow = Math.min(CONFIG.maxSlow, s.slow + .05 * l); }),
      special('linger','Lingering',   '+0.5s slow duration / level', 5, .75, 1.4, 2, (s, l) => { s.slowDur += .5 * l; }),
      special('nova',  'Frost nova',  'Bigger area, +16 radius / level', 4, 2, 1.6, 3, (s, l) => { s.splash += 16 * l; }),
      special('freeze','Flash freeze','4% stun chance / level (0.45s, then immune for 4s)', 5, 1.75, 1.5, 4, (s, l) => { s.stun = .04 * l; }),
    ] },
  toxin: {
    name:'Toxin', cost:100, color:'#8bdc5a', desc:'Poison over time. Nullbugs immune, No-poison bosses too.', pspeed:520,
    base:{ dmg:1.5, range:210, rate:1, air:true, ground:true, multi:1, crit:0, critMul:2, splash:50, poison:10, poisonDur:4 },
    ups:[
      special('venom', 'Potency',     '+35% poison dps / level', 10, .6, 1.35, 2, (s, l) => { s.poison *= 1 + .35 * l; }, { value:true }),
      special('long',  'Long acting', '+1s poison duration / level', 5, .7, 1.4, 2, (s, l) => { s.poisonDur += l; }),
      special('cloud', 'Toxic cloud', 'Bigger cloud, +16 radius / level', 4, 1.4, 1.55, 3, (s, l) => { s.splash += 16 * l; }),
      special('plague','Plague',      'Poisoned enemies spread it when they die', 1, 4, 1, 5, (s) => { s.spread = true; }),
    ] },
  flak: {
    name:'Flak', cost:110, color:'#c58ae8', desc:'Anti-air specialist. Cannot hit ground enemies.', pspeed:900,
    base:{ dmg:60, range:300, rate:1.5, air:true, ground:false, multi:1, crit:0, critMul:2, splash:50 },
    ups:[
      special('shrap', 'Shrapnel',    '+20 splash radius / level', 6, .64, 1.4, 2, (s, l) => { s.splash += 20 * l; }),
      special('burst', 'Burst fire',  '+1 target at once / level', 3, 1.6, 1.8, 4, (s, l) => { s.multi += l; }, { value:true }),
    ] },

  // ---- late-game tiers: far more expensive, far stronger per turret ----
  tesla: {
    name:'Tesla', cost:12000, color:'#8ab4ff', desc:'Chain lightning jumps between enemies.', pspeed:1400,
    base:{ dmg:3472, range:225, rate:2, air:true, ground:true, multi:1, crit:0, critMul:2, splash:0, chain:3, chainKeep:.7 },
    ups:[
      special('arcs',   'More arcs',     '+1 chain jump / level',        8, 1, 1.5, 2, (s, l) => { s.chain += l; }, { value:true }),
      special('arcdmg', 'Conductive',    'Chain jumps keep more damage', 4, 1.2, 1.7, 3, (s, l) => { s.chainKeep = Math.min(.95, .7 + .06 * l); }, { value:true }),
      special('arcstun','Static shock',  '4% stun chance / level',       5, 1.5, 1.6, 4, (s, l) => { s.stun = .04 * l; }),
    ] },
  rail: {
    name:'Railgun', cost:480000, color:'#ff9ec7', desc:'Piercing beam hits everything in a line.', pspeed:0,
    base:{ dmg:884000, range:390, rate:.7, air:true, ground:true, multi:1, crit:0, critMul:2, splash:0, beam:true },
    ups:[
      special('rcrit',  'Overcharge',    '+8% crit chance / level',      5, .8, 1.7, 2, (s, l) => { s.crit += .08 * l; s.critMul = 2.5 + .3 * l; }, { value:true }),
      special('twinr',  'Twin rails',    'Fire +1 beam at another target / level', 3, 3, 2.2, 5, (s, l) => { s.multi += l; }, { value:true }),
    ] },
  inferno: {
    name:'Inferno', cost:13500000, color:'#ff7a3d', desc:'Rapid-fire flame burst. Short range.', pspeed:700,
    base:{ dmg:2025000, range:165, rate:8, air:true, ground:true, multi:1, crit:0, critMul:2, splash:85 },
    ups:[
      special('wide',   'Wide flames',   '+12% splash radius / level',   6, .5, 1.5, 2, (s, l) => { s.splash *= 1 + .12 * l; }),
      special('burn',   'Burning',       'Burn damage over time (not vs Nullbug)', 8, .4, 1.5, 2, (s, l) => { s.poison = s.dmg * .8 * l; s.poisonDur = 3; }, { value:true }),
    ] },
  singularity: {
    name:'Singularity', cost:1500000000, color:'#b266ff', desc:'Giant splash; enemies take extra damage.', pspeed:480,
    base:{ dmg:2170000000, range:255, rate:.6, air:true, ground:true, multi:1, crit:0, critMul:2, splash:170, vuln:.25 },
    ups:[
      special('horizon','Event horizon', '+10% radius / level',          6, .5, 1.6, 2, (s, l) => { s.splash *= 1 + .1 * l; }),
      special('crush',  'Gravity crush', '+10% extra damage taken / level', 5, .8, 1.7, 3, (s, l) => { s.vuln += .1 * l; }),
    ] },
  orbital: {
    name:'Orbital', cost:150000000000, color:'#fff2a8', desc:'Satellite strikes anywhere on the map.', pspeed:2000,
    base:{ dmg:182000000000, range:1500, rate:1, air:true, ground:true, multi:4, crit:0, critMul:2, splash:60 },
    ups:[
      special('salvo',  'Salvo',         '+1 simultaneous strike / level', 10, .5, 1.6, 2, (s, l) => { s.multi += l; }, { value:true }),
      special('ocrit',  'Targeting AI',  '+6% crit chance / level',      5, .8, 1.8, 3, (s, l) => { s.crit += .06 * l; s.critMul = 2.5 + .25 * l; }, { value:true }),
    ] },
  comet: {
    name:'Comet', cost:22500000000000, color:'#9fe8ff', desc:'Hurls slow, enormous comets that crush everything where they land.', pspeed:520,
    base:{ dmg:150000000000000, range:285, rate:.5, air:true, ground:true, multi:1, crit:0, critMul:2, splash:150 },
    ups:[
      special('crater', 'Crater',        '+12% splash radius / level',     6, .5, 1.5, 2, (s, l) => { s.splash *= 1 + .12 * l; }),
      special('twinc',  'Twin comets',   'Hurl +1 comet at another target / level', 3, 3, 2.2, 5, (s, l) => { s.multi += l; }, { value:true }),
    ] },
};
for (const k in TURRET) TURRET[k].key = k;

// Level upgrade: price to go from `level` to `level + 1`, and the stats at a given level.
const levelCost = (type, level) => Math.round(TURRET[type].cost * LVL.cost[level]);
// Price of a special upgrade's next level (`lvl` = levels already bought).
// Specials flagged `value` (extra targets, crits, chain, sniper/rapid fire, poison potency...) show up in dps. They are priced from
// the turret's LEVEL value (its price plus what its levels cost, not what earlier specials cost) times multiShare times the dps the
// upgrade adds measured against the turret's plain level dps. So a special adding the same dps always costs the same, and each
// further level of it costs specialGrowth more: an extra bullet can never get cheaper. The rest (splash, slow, stun...) use a fixed factor.
// Past level 10 the levels give less and less, so pricing specials from the raw gold spent would make them absurdly dear on a high level
// turret: the level value is capped at what the same damage multiplier would have cost on the efficient part of the curve.
const mileMulOf = t => Math.pow(CONFIG.mileMul, t.ms || 0);                                  // damage multiplier from the milestones a turret has bought
const levelPrice = t => Math.round(levelCost(t.type, t.level) * mileMulOf(t));               // what the next level really costs this turret
const mileNeed = t => CONFIG.mileEvery * ((t.ms || 0) + 1);                                    // level the next milestone unlocks at
const mileAvail = t => (t.ms || 0) < Math.floor(CONFIG.maxLevel / CONFIG.mileEvery) && t.level >= mileNeed(t);
const mileCost = t => Math.round(TURRET[t.type].cost * LVL.dmg[t.level] * mileMulOf(t) * CONFIG.mileShare);
const levelValue = t => { let g = TURRET[t.type].cost; for (let l = 1; l < t.level; l++) g += levelCost(t.type, l); return Math.min(g, TURRET[t.type].cost * LVL.dmg[t.level] * CONFIG.levelValueCap) * mileMulOf(t); };
// ---------------------------------------------------------------- SPELLS
// One spell per turret type, only available once a turret of that type is MAX LEVEL, for roughly the price of another fully levelled
// turret. Unlock it once; cast it from the spell bar. Five kinds, so they feel different:
//   self    boosts every turret of that type (stats in `mods`) for `dur` seconds
//   team    boosts EVERY turret you own (`team`) for `dur` seconds
//   freeze  freezes enemies in range of that type for `freeze` seconds, then `mods` slow them
//   strike  instantly removes a share of enemies' MAX hp (so it stays relevant at any round); long cooldowns
//   burn    sets enemies in range on fire: a share of max hp per second
//   debuff  every enemy takes extra damage from all turrets
//   laser   hits the enemy with the most current hp for a share of its max hp
//   comet   (aimed: you click a spot) hits everything in a circle there for `mult` x the damage of the turret that supplies the use
// Spells marked `unit` are bought PER TURRET: each turret you buy it for is one use, with its own recharge, and the uses are spent in the
// order you bought them. The others are bought once for the whole turret type.
// Every turret has a spell, unlocked from a level 100 turret. Because that costs a level 100 turret's worth of gold (the Archer's is ~17 million
// gold) the early turrets' spells only show up long after those turrets stopped mattering on their own: they are a late power spike you
// pay for. Nothing in the difficulty assumes you have spells.
const SPELLS = {
  gun:         { kind:'self',   name:'Volley',          dur:8,  cd:70,  mods:{ dmg:2 },
                 desc:'All Archers deal +100% damage.' },
  cannon:      { kind:'self',   name:'Barrage',         dur:8,  cd:70,  mods:{ dmg:2 },
                 desc:'All Cannons deal +100% damage.' },
  frost:       { kind:'self',   name:'Deep freeze',     dur:8,  cd:70,  mods:{ rate:2, splash:1.5, stun:.25, stunDur:.8 },
                 desc:'All Frost turrets fire twice as fast, with 50% bigger clouds and a 25% chance per hit to freeze for 0.8s.' },
  toxin:       { kind:'self',   name:'Blight',          dur:8,  cd:70,  mods:{ dmg:2, spread:true },
                 desc:'All Toxin turrets deal +100% poison damage, and poison spreads when its victim dies.' },
  flak:        { kind:'strike', name:'Skybreaker',      dur:0,  cd:90,  strike:{ pct:.5, bossPct:.3, count:Infinity, ground:false, air:true },
                 desc:'Instantly removes 50% of the max hp of every flying enemy (air bosses 30%).' },
  tesla:       { kind:'self',   name:'Storm',           dur:7,  cd:80,  mods:{ chain:4, stun:.3, stunDur:1.2, stunBreak:true, rate:1.5 },
                 desc:'All Tesla turrets: +4 chain jumps, 1.5x fire rate, and a 30% stun chance per hit that lasts 1.2s and ignores the usual stun immunity, so even bosses stay frozen.' },
  rail:        { kind:'self',   name:'Overcharge',      dur:7,  cd:70,  mods:{ rate:1.6, crit:1 },
                 desc:'All Railguns fire 1.6x as fast and every shot is a critical hit.' },
  inferno:     { kind:'burn',   unit:true, name:'Firestorm',  dur:6, cd:90, burn:{ pct:.05, bossPct:.03 },
                 desc:'Each Inferno you buy this for gets ONE use: it sets everything around it on fire for 5% of max hp per second for 6s (bosses 3%). Burns from different uses stack.' },
  singularity: { kind:'team',   name:'Overload',        dur:8,  cd:80,  team:{ dmg:1.3 },
                 desc:'EVERY turret you own deals +30% damage.' },
  orbital:     { kind:'laser',  unit:true, name:'Orbital laser', dur:0, cd:60, pct:.10,
                 desc:'Each Orbital you buy this for gets ONE use: a laser from the sky hits the enemy with the most current hp for 10% of its max hp.' },
  comet:       { kind:'comet',  unit:true, aim:true, name:'Comet strike', dur:0, cd:75, mult:50, radius:170,
                 desc:'Each Comet you buy this for gets ONE use: click anywhere on the map and a comet crashes down there, hitting everything in a wide circle for 50x the damage of the shot of the turret that supplies the use.' },
};
// price = what it costs to level a turret of that type up to the spell level (its price plus those level-ups) times spellCostShare
const maxLevelValue = type => { let g = TURRET[type].cost; for (let l = 1; l < CONFIG.spellMinLevel; l++) g += levelCost(type, l); return g; };
const spellPrice = type => Math.round(maxLevelValue(type) * (SPELLS[type].unit ? CONFIG.spellUnitShare : CONFIG.spellCostShare));
// stats of a turret while a spell changes them
function withSpell(s, m) {
  const o = { ...s };
  if (m.dmg) { o.dmg *= m.dmg; if (o.poison) o.poison *= m.dmg; }
  if (m.rate) o.rate *= m.rate; if (m.splash) o.splash *= m.splash; if (m.poison) o.poison *= m.poison; if (m.spread) o.spread = true;
  if (m.stunDur) o.stunDur = Math.max(o.stunDur || 0, m.stunDur); if (m.stunBreak) o.stunBreak = true;   // stunBreak: this spell's stuns ignore the immunity window
  if (m.chain) o.chain = (o.chain || 0) + m.chain; if (m.stun) o.stun = Math.max(o.stun || 0, m.stun); if (m.crit) o.crit = Math.min(1, (o.crit || 0) + m.crit);
  if (m.multi) o.multi += m.multi; if (m.vuln) o.vuln = (o.vuln || 0) + m.vuln;
  if (m.slow) o.slow = Math.max(o.slow || 0, m.slow); if (m.slowDur) o.slowDur = (o.slowDur || 0) + m.slowDur;
  return o;
}

const upCost = (t, u, lvl) => {
  if (u.value) {
    const now = dpsOf(t.s), after = dpsOf(computeStats(t.type, t.level, { ...t.lv, [u.id]: lvl + 1 }, t.ms)), plain = dpsOf(computeStats(t.type, t.level, {}, t.ms));
    return Math.max(1, Math.round(levelValue(t) * CONFIG.multiShare * Math.max(0, after - now) / plain * Math.pow(CONFIG.specialGrowth, lvl)));
  }
  return Math.round(TURRET[t.type].cost * u.cost * Math.pow(u.growth, lvl));
};

function computeStats(type, level, spec, ms = 0) {
  const s = { ...TURRET[type].base };
  const k = LVL.dmg[level] * Math.pow(CONFIG.mileMul, ms);
  s.dmg *= k; if (s.poison) s.poison *= k;                       // poison turrets deal their damage over time
  s.range *= LVL.range[level];
  for (const u of TURRET[type].ups) { const l = spec[u.id] || 0; if (l > 0) u.apply(s, l); }
  return s;
}
function recompute(t) { t.s = computeStats(t.type, t.level, t.lv, t.ms); }
// Damage per second of a stat block, for display and comparisons. Counts every target the turret hits at once, expected crits,
// the lightning chain (assuming enough enemies to jump to) and poison. Splash and piercing depend on how enemies bunch up, so
// they are not counted.
const dpsOf = s => {
  const crit = 1 + (s.crit || 0) * ((s.critMul || 1) - 1);
  const chain = s.chain ? (1 - Math.pow(s.chainKeep, s.chain + 1)) / (1 - s.chainKeep) : 1;
  return s.dmg * s.rate * s.multi * crit * chain + (s.poison || 0);
};
