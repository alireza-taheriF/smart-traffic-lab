#!/usr/bin/env node
/* Stress / robustness bench ("random Mashhad day").
   Every run draws its OWN random conditions, so the controller is tested far from the clean benchmark:
     - load 350-1150 veh/h on the main entries, unbalanced side roads, one direction heavier (tidal flow)
     - a peak (rush-hour bump) at a random time, platoons from upstream signals (on/off arrivals)
     - random turning shares per entry (left 10-35 %, right 10-25 %), 15-30 % motorcycles
     - imperfect camera: 4-20 % vehicles missed + random over/under-count
     - 50 % of runs: a car stops in a lane near the stop line for 2 min (taxi / double parking)
     - 30 % of runs: sensors fail for 4 min (watchdog must fall back to fixed time)
     - 2 ambulances at random times and entries
   Baselines, on the identical vehicle stream:
     A) current Iran-style plan (35 s through / 12 s left)
     B) a fixed-time plan TUNED for that run (Webster splits from the true demand, best of 4 cycle lengths)
   Usage: node bench/stress.js [runs=120] [seed0=5000]   ->  results/stress.json */
const fs = require('fs'), path = require('path');
const T = require('../src/traffic-core.js');
const RUNS = +(process.argv[2] || 120), SEED0 = +(process.argv[3] || 5000);
const WARM = 300, MEAS = 1800, DT = 0.1;

function rngOf(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const U = (r, a, b) => a + (b - a) * r();

function drawConditions(seed) {
  const r = rngOf(seed * 7919 + 13);
  const u = r();
  const layout = u < 0.55 ? 'cross' : u < 0.75 ? 'corridor' : u < 0.88 ? 'tee' : 'grid';
  return {
    seed, layout,
    base: U(r, 350, layout === 'cross' ? 1150 : 950),
    sideW: [U(r, 0.3, 0.9), U(r, 0.75, 1.0), U(r, 0.3, 0.9), U(r, 0.75, 1.0)],   // N,E,S,W
    tidalSide: Math.floor(r() * 4), tidal: U(r, 1.0, 1.5),
    peakAt: U(r, WARM + 300, WARM + MEAS - 300), peakAmp: U(r, 0.1, 0.45), peakW: U(r, 200, 500),
    platoonAmp: U(r, 0, 0.6), platoonT: U(r, 80, 120), platoonPh: [0, 1, 2, 3].map(() => U(r, 0, 2 * Math.PI)),
    left: [0, 1, 2, 3].map(() => U(r, 0.10, 0.35)), rightS: [0, 1, 2, 3].map(() => U(r, 0.10, 0.25)),
    moto: U(r, 0.15, 0.30),
    sensorMiss: U(r, 0.04, 0.20), sensorNoise: U(r, 0, 2.0),
    block: r() < 0.5 ? { at: U(r, WARM + 100, WARM + MEAS - 300), dur: 120, pick: r() } : null,
    outage: r() < 0.3 ? { at: U(r, WARM + 100, WARM + MEAS - 400), dur: 240 } : null,
    ev: [U(r, WARM + 100, WARM + 800), U(r, WARM + 900, WARM + MEAS - 200)],
    evEntry: [r(), r()],
  };
}

function profile(c, t) { return 1 + c.peakAmp * Math.exp(-0.5 * ((t - c.peakAt) / c.peakW) ** 2); }

function installDemand(w, c) {
  const D = w.demand, ents = w.base.net.entries;
  const side = i => ents[i].toSide;
  const wOf = i => c.sideW[side(i)] * (side(i) === c.tidalSide ? c.tidal : 1);
  const rateAt = (e, t) => {
    let pl = 1 + c.platoonAmp * Math.sign(Math.sin(2 * Math.PI * t / c.platoonT + c.platoonPh[side(e.idx)]));
    return c.base * wOf(e.idx) * profile(c, t) * pl;
  };
  const rmax = e => c.base * wOf(e.idx) * (1 + c.peakAmp) * (1 + c.platoonAmp) + 1;
  D.rateOf = rateAt;
  D.draw = function (e, t) {                // thinning: exact non-homogeneous Poisson arrivals
    const lam = rmax(e) / 3600;
    for (let g = 0; g < 1000; g++) { t += -Math.log(1 - e.rng()) / lam; if (e.rng() * rmax(e) <= rateAt(e, t)) return t; }
    return t;
  };
  D.makeSpec = function (rng, entry, kind) {
    const s = side(entry), L = c.left[s], Rt = c.rightS[s];
    const k = kind || (rng() < c.moto ? 'moto' : 'car');
    const turns = []; for (let i = 0; i < 8; i++) { const q = rng(); turns.push(q < L ? 3 : q < L + Rt ? 1 : 0); }
    return { id: this.vid++, kind: k, len: { car: 4.6, moto: 2.2, amb: 6.0 }[k] || 4.6, turns, gps: rng() < 0.6, entry };
  };
  D.entries.forEach(e => { e.next = D.draw(e, w.t); });
}

/* fixed-time plan tuned for this run's true demand (Webster), cycle scaled by m */
function websterPlan(w, c, m) {
  const net = w.base.net, n0 = net.nodes[0], NL = net.lanes, SAT = 1700;
  let pf = 0; for (let t = WARM; t < WARM + MEAS; t += 10) pf += profile(c, t); pf /= MEAS / 10;
  const volSide = [0, 1, 2, 3].map(s => c.base * c.sideW[s] * (s === c.tidalSide ? c.tidal : 1) * pf);   // veh/h arriving on each side
  const y = n0.phases.map(ph => Math.max(...ph.sides.map(s => {
    const v = volSide[s], L = c.left[s], Rt = c.rightS[s];
    if (ph.kind === 'L') return v * L / SAT;
    if (ph.kind === 'T') return v * (1 - L) / (Math.max(1, NL - 1) * SAT);
    return v / (NL * SAT);
  })));
  const Y = Math.min(0.88, y.reduce((a, b) => a + b, 0)), Lost = 5 * y.length;
  const C = Math.min(160, Math.max(45, (1.5 * Lost + 5) / (1 - Y))) * m;
  return y.map(yi => Math.max(7, (C - Lost) * yi / Y));
}

function runOnce(c, plan) {
  const w = new T.World(c.layout, { leftMode: 'protected', sensorMiss: c.sensorMiss, sensorNoise: c.sensorNoise, fixedPlan: plan || null }, c.seed);
  w.setRate(c.base); installDemand(w, c);
  const steps = (WARM + MEAS) / DT; let reset = false, viol = 0, sigViol = [0, 0], blocked = null, fb = 0;
  const q = { a: 0, b: 0, n: 0 }, mw = { a: 0, b: 0 }, d0 = [0, 0];
  const evDone = [false, false];
  for (let i = 0; i < steps; i++) {
    const t = w.t;
    if (!reset && t >= WARM) { w.resetStats(); reset = true; d0[0] = w.base.stats.n; d0[1] = w.smart.stats.n; }
    for (let k = 0; k < 2; k++) if (!evDone[k] && t >= c.ev[k]) {
      evDone[k] = true; const spec = w.demand.makeEV('amb', Math.floor(c.evEntry[k] * w.base.net.entries.length)); w.extra.push(spec);
    }
    if (c.outage) w.opts.fault = t >= c.outage.at && t < c.outage.at + c.outage.dur;
    if (c.block && !blocked && t >= c.block.at) {
      blocked = [w.base, w.smart].map(sim => {
        const A = sim.net.entries[Math.floor(c.block.pick * sim.net.entries.length)];
        const L = A.lanes[A.lanes.length - 1];                       // curb lane
        const Ctor = sim.vehs.length ? sim.vehs[0].constructor : null; if (!Ctor) return null;
        const v = new Ctor({ id: 1e9, kind: 'car', len: 4.6, turns: [0, 0, 0, 0, 0, 0, 0, 0], gps: false, entry: 0 }, sim.t);
        v.vcap = 1e-4; v.v = 0;
        const s = Math.max(0, L.len - 25);
        if (L.vehicles.some(o => Math.abs(o.s - s) < 6)) v.s = s;
        sim.place(v, L, s); return { sim, v, L };
      });
    }
    if (blocked && t >= c.block.at + c.block.dur) {
      blocked.forEach(b => { if (!b) return; const ix = b.v.link.vehicles.indexOf(b.v); if (ix >= 0) b.v.link.vehicles.splice(ix, 1); });
      blocked = []; c.block.at = Infinity;
    }
    w.step(DT);
    if (reset) {
      if (i % 100 === 0) { const a = w.base.metrics(), b = w.smart.metrics(); q.a += a.queue; q.b += b.queue; q.n++; mw.a = Math.max(mw.a, a.maxWait); mw.b = Math.max(mw.b, b.maxWait); if (w.smart.net.nodes.some(n => n.fallback)) fb++; }
      // signal-level safety: no two conflicting movements may show green/yellow together (checked every 0.1 s)
      [w.base, w.smart].forEach((sim, si) => sim.net.nodes.forEach(n => {
        const on = n.connList.filter(cn => sim.light(n, cn.a, cn.turn) !== 'R');
        for (const x of on) for (const y of on) if (x.a !== y.a && x.conflicts.includes(y) && !(x.turn === 3 && !n.protected)) sigViol[si]++;
      }));
      if (i % 5 === 0) [w.base, w.smart].forEach(s => s.net.nodes.forEach(n => {
        const o = n.connList.filter(cn => cn.vehicles.length);
        for (const x of o) for (const y of o) if (x !== y && x.conflicts.includes(y)) viol++;
      }));
    }
  }
  const a = w.base.metrics(), b = w.smart.metrics();
  const ev = s => s.stats.ev.map(e => e.time);
  return {
    fixed: { delay: a.avgStopAll, queue: q.a / q.n, maxWait: mw.a, thr: (w.base.stats.n - d0[0]) * 3600 / MEAS, ev: ev(w.base), evRisky: w.base.stats.risky, redRuns: w.base.stats.redRuns },
    smart: { delay: b.avgStopAll, queue: q.b / q.n, maxWait: mw.b, thr: (w.smart.stats.n - d0[1]) * 3600 / MEAS, ev: ev(w.smart), redRuns: w.smart.stats.redRuns, fallbackSec: fb * 10 },
    conflicts: viol, sigViolFixed: sigViol[0], sigViolSmart: sigViol[1],
  };
}

module.exports = { drawConditions, installDemand, websterPlan, runOnce, profile, WARM, MEAS };
if (require.main === module) {
const rows = [];
const t0 = Date.now();
for (let k = 0; k < RUNS; k++) {
  const c = drawConditions(SEED0 + k);
  const iran = runOnce(Object.assign({}, c, { block: c.block && Object.assign({}, c.block) }), null);
  let best = null;
  for (const m of [0.8, 1.0, 1.25, 1.6]) {
    const plan = websterPlan(new T.World(c.layout, { leftMode: 'protected' }, 1), c, m);
    const r = runOnce(Object.assign({}, c, { block: c.block && Object.assign({}, c.block) }), plan);
    if (!best || r.fixed.delay < best.r.fixed.delay) best = { r, plan, m };
  }
  const row = {
    seed: c.seed, layout: c.layout, load: Math.round(c.base), block: !!c.block, outage: !!c.outage,
    sensorMiss: +c.sensorMiss.toFixed(2), sensorNoise: +c.sensorNoise.toFixed(2), platoon: +c.platoonAmp.toFixed(2),
    smart: iran.smart, iran: iran.fixed, tuned: best.r.fixed, tunedPlan: best.plan.map(x => +x.toFixed(1)), tunedCycleMul: best.m,
    smartSameAcrossBaselines: Math.abs(best.r.smart.delay - iran.smart.delay) < 1e-9,
    gainVsIran: 1 - iran.smart.delay / iran.fixed.delay, gainVsTuned: 1 - iran.smart.delay / best.r.fixed.delay,
    conflicts: iran.conflicts + best.r.conflicts,
  };
  rows.push(row);
  console.log(`${String(k + 1).padStart(3)} ${c.layout.padEnd(8)} load ${String(row.load).padStart(4)}${row.block ? ' block' : '      '}${row.outage ? ' outage' : '       '}  delay iran ${row.iran.delay.toFixed(1).padStart(5)} tuned ${row.tuned.delay.toFixed(1).padStart(5)} smart ${row.smart.delay.toFixed(1).padStart(5)}  gain ${(row.gainVsIran * 100).toFixed(0).padStart(3)}% / ${(row.gainVsTuned * 100).toFixed(0).padStart(3)}%  conflicts ${row.conflicts}`);
}
fs.mkdirSync(path.join(__dirname, '..', 'results'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'results', 'stress.json'), JSON.stringify({ runs: RUNS, seed0: SEED0, warm: WARM, meas: MEAS, rows }, null, 1));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
