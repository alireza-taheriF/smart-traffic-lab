const test = require('node:test'), assert = require('node:assert');
const T = require('../src/traffic-core.js');

function conflicts(w) {
  let v = 0;
  [w.base, w.smart].forEach(s => s.net.nodes.forEach(n => {
    const occ = n.connList.filter(c => c.vehicles.length);
    for (const a of occ) for (const b of occ) if (a !== b && a.conflicts.includes(b)) v++;
  }));
  return v;
}

for (const scn of Object.keys(T.SCENARIOS)) for (const mode of ['protected', 'permissive']) {
  test(`safety kernel: no conflicting movements at once (${scn}, ${mode})`, () => {
    const w = new T.World(scn, { leftMode: mode }, 7); w.setRate(900);
    let bad = 0;
    for (let i = 0; i < 6000; i++) {
      if (i === 1500) w.addEV('amb'); if (i === 2500) w.addEV('fire'); if (i === 3000) w.addEV('police');
      w.step(0.1); if (i % 5 === 0) bad += conflicts(w);
    }
    assert.strictEqual(bad, 0);
  });
}

test('adaptive control beats fixed-time by >=40% delay in heavy traffic (cross, protected left)', () => {
  let g = 0; const K = 3;
  for (let k = 0; k < K; k++) {
    const w = new T.World('cross', { leftMode: 'protected' }, 101 + k); w.setRate(950);
    for (let i = 0; i < 3000; i++) w.step(0.1); w.resetStats();
    for (let i = 0; i < 12000; i++) w.step(0.1);
    g += 1 - w.smart.metrics().avgStopAll / w.base.metrics().avgStopAll;
  }
  assert.ok(g / K >= 0.40, 'gain ' + (g / K));
});

test('ambulance crosses with (almost) no stop under the smart controller', () => {
  const w = new T.World('cross', { leftMode: 'protected' }, 5); w.setRate(500);
  for (let i = 0; i < 3000; i++) w.step(0.1); w.resetStats(); w.addEV('amb');
  for (let i = 0; i < 2400; i++) w.step(0.1);
  const e = w.smart.stats.ev[0]; assert.ok(e, 'ambulance finished'); assert.ok(e.stopped < 5, 'stopped ' + e.stopped);
  assert.strictEqual(w.smart.stats.risky, 0);
});

test('watchdog falls back to the fixed plan when sensors fail', () => {
  const w = new T.World('cross', { leftMode: 'protected', fault: true }, 3); w.setRate(500);
  for (let i = 0; i < 600; i++) w.step(0.1);
  assert.strictEqual(w.smart.net.nodes[0].fallback, true);
});

test('deterministic: same seed gives same result', () => {
  const run = () => { const w = new T.World('cross', {}, 42); w.setRate(600); for (let i = 0; i < 3000; i++) w.step(0.1); return w.smart.metrics().done; };
  assert.strictEqual(run(), run());
});

function lightConflicts(w) {
  let v = 0;
  [w.base, w.smart].forEach(s => s.net.nodes.forEach(n => {
    const on = n.connList.filter(c => s.light(n, c.a, c.turn) !== 'R');
    for (const a of on) for (const b of on) if (a.a !== b.a && a.conflicts.includes(b) && !(a.turn === 3 && !n.protected)) v++;
  }));
  return v;
}

for (const scn of Object.keys(T.SCENARIOS)) {
  test(`v2: lights never show two conflicting movements, incl. overlaps, EVs and sensor failure (${scn})`, () => {
    const w = new T.World(scn, { leftMode: 'protected' }, 11); w.setRate(1000);
    w.demand.entries.forEach((e, i) => { e.weight = [0.4, 1.3, 0.6, 0.9][w.base.net.entries[i].toSide]; });
    let bad = 0;
    for (let i = 0; i < 9000; i++) {
      if (i === 1500) w.addEV('amb'); if (i === 2600) w.addEV('fire'); if (i === 2700) w.addEV('police');
      w.opts.fault = i > 5000 && i < 6500;
      w.step(0.1); bad += lightConflicts(w); if (i % 5 === 0) bad += conflicts(w);
    }
    assert.strictEqual(bad, 0);
    assert.ok(w.smart.net.nodes.some(n => n.phases.some(p => p.kind === 'S')) || scn === 'tee');
  });
}

test('v1 is still selectable and differs from v2', () => {
  const run = algo => { const w = new T.World('cross', { leftMode: 'protected', algo }, 42); w.setRate(950); for (let i = 0; i < 6000; i++) w.step(0.1); return w.smart.metrics().avgStopAll; };
  assert.notStrictEqual(run('v1'), run('v2'));
});

test('v2 beats a fixed plan TUNED for the demand by >=25% in heavy random traffic (held-out seeds)', () => {
  const D = require('../bench/dev.js'), S = require('../bench/stress.js');
  let g = 0; const seeds = [7003, 7007, 7031];
  for (const sd of seeds) { const c = D.heavy(sd), b = D.baseline(c), r = S.runOnce(D.copy(c), null); g += 1 - r.smart.delay / b.best; }
  assert.ok(g / seeds.length >= 0.25, 'gain ' + g / seeds.length);
});
