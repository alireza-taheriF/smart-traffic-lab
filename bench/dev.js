#!/usr/bin/env node
/* Heavy-traffic harness used to IMPROVE the controller.
   Seeds here are separate from the stress set (5000..5149) and from the final held-out heavy set, so tuning cannot
   leak into the verification numbers.
   Usage: node bench/dev.js <seed0> <runs> [algo=v1|v2] [--base] [--diag]
     --base : compute and cache the baseline (best of Iran plan and 4 Webster-tuned cycles) for these seeds
   Heavy = main-entry load 900-1150 veh/h (cross/tee) or 850-1000 (corridor/grid), everything else as in stress.js. */
const fs = require('fs'), path = require('path');
const S = require('./stress.js');
const T = require('../src/traffic-core.js');

function rngOf(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function heavy(seed) {
  const c = S.drawConditions(seed), r = rngOf(seed * 104729 + 3);
  c.base = (c.layout === 'cross' || c.layout === 'tee') ? 900 + 250 * r() : 850 + 150 * r();
  return c;
}
const copy = c => Object.assign({}, c, { block: c.block && Object.assign({}, c.block) });

function baseline(c) {
  const iran = S.runOnce(copy(c), null).fixed;
  let best = { delay: iran.delay, maxWait: iran.maxWait, plan: 'iran' };
  for (const m of [0.8, 1.0, 1.25, 1.6]) {
    const plan = S.websterPlan(new T.World(c.layout, { leftMode: 'protected' }, 1), c, m);
    const f = S.runOnce(copy(c), plan).fixed;
    if (f.delay < best.delay) best = { delay: f.delay, maxWait: f.maxWait, plan: plan.map(x => +x.toFixed(1)), m };
  }
  return { seed: c.seed, layout: c.layout, load: Math.round(c.base), iran: iran.delay, best: best.delay, bestMaxWait: best.maxWait, plan: best.plan };
}

module.exports = { heavy, baseline, copy };

if (require.main === module) {
  const seed0 = +process.argv[2], N = +process.argv[3], algo = process.argv[4] && !process.argv[4].startsWith('--') ? process.argv[4] : 'v1';
  const cacheF = path.join(__dirname, '..', 'results', `heavy-baseline-${seed0}-${N}.json`);
  let base;
  if (process.argv.includes('--base') || !fs.existsSync(cacheF)) {
    base = []; for (let k = 0; k < N; k++) base.push(baseline(heavy(seed0 + k)));
    fs.writeFileSync(cacheF, JSON.stringify(base, null, 1));
  } else base = JSON.parse(fs.readFileSync(cacheF, 'utf8'));
  T.TUNE.algo = algo;
  const g = [], rows = [];
  let conf = 0, red = 0;
  for (let k = 0; k < N; k++) {
    const c = heavy(seed0 + k), r = S.runOnce(copy(c), null), b = base[k];
    const gain = 1 - r.smart.delay / b.best;
    g.push(gain); conf += r.conflicts; red += r.smart.redRuns;
    rows.push({ seed: c.seed, layout: c.layout, load: b.load, best: b.best, smart: r.smart.delay, gain, maxW: r.smart.maxWait, bestMaxW: b.bestMaxWait });
  }
  const m = a => a.reduce((s, x) => s + x, 0) / a.length;
  const sorted = [...g].sort((a, b) => a - b);
  const byL = {}; rows.forEach(r => (byL[r.layout] = byL[r.layout] || []).push(r.gain));
  console.log(`${algo}: mean gain vs best fixed ${(m(g) * 100).toFixed(1)}%  median ${(sorted[N >> 1] * 100).toFixed(1)}%  worst ${(sorted[0] * 100).toFixed(1)}%  p10 ${(sorted[Math.floor(N / 10)] * 100).toFixed(1)}%  | ` +
    Object.entries(byL).map(([l, a]) => `${l} ${(m(a) * 100).toFixed(0)}%`).join(' ') +
    `  | delay best ${m(rows.map(r => r.best)).toFixed(1)} smart ${m(rows.map(r => r.smart)).toFixed(1)} | maxWait smart ${Math.max(...rows.map(r => r.maxW)).toFixed(0)} best ${Math.max(...rows.map(r => r.bestMaxW)).toFixed(0)} | conflicts ${conf} redRuns ${red}`);
  if (process.argv.includes('--diag')) rows.sort((a, b) => a.gain - b.gain).forEach(r => console.log(' ', r.seed, r.layout, r.load, 'best', r.best.toFixed(1), 'smart', r.smart.toFixed(1), (r.gain * 100).toFixed(0) + '%', 'maxW', r.maxW.toFixed(0)));
}
