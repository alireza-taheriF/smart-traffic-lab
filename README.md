# 🚦 Smart Traffic Lab

**A live simulator that compares the fixed-time traffic signal common in Iran with an adaptive controller — on exactly the same random traffic.**
4-way, T-junction, 3-intersection corridor and 2×2 grid · protected left turns (as in Mashhad) · ambulance / fire truck / police preemption · a live "why did the system decide that" log.

[![فارسی](https://img.shields.io/badge/README-%D9%81%D8%A7%D8%B1%D8%B3%DB%8C-blue)](README.fa.md)
[![tests](https://img.shields.io/badge/tests-18%20passing-brightgreen)](tests/core.test.js)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)
[![Live demo](https://img.shields.io/badge/live-demo-0b7a75)](https://alireza-taheriF.github.io/smart-traffic-lab/)

### ▶ [Try the live lab](https://alireza-taheriF.github.io/smart-traffic-lab/)

[![demo video](docs/assets/demo.gif)](docs/assets/demo.mp4)

<sub>Click the animation for the full MP4. The UI is in Persian (RTL); this README explains everything.</sub>

---

## Headline result

With **protected left turns** (dedicated left lane + left arrow, the Mashhad layout), the adaptive controller (algorithm **v2**) cuts the mean stopped time per vehicle by **≈48–71 %** compared with the fixed-time baseline. This holds from light to very heavy traffic. The gain is smaller (27 %) only on a T-junction pushed past its physical capacity.

| Layout | load 300 | 500 | 750 (rush hour) | 950 | 1100 (very heavy) | 1300 (near lock) |
|---|---:|---:|---:|---:|---:|---:|
| 4-way | **57 %** | **49 %** | **55 %** | **57 %** | **62 %** | **49 %** |
| T-junction | **71 %** | **59 %** | **64 %** | 27 % (over capacity) | – | – |
| Corridor (3 junctions) | **64 %** | – | **54 %** (load 600) | **55 %** (load 900) | – | – |
| Grid 2×2 | **60 %** | – | **49 %** (load 600) | **48 %** (load 900) | – | – |

<sub>Load = vehicles/hour per main (east/west) entry; north/south get 65 %. Improvement = reduction of mean stopped time per vehicle **including vehicles still queued at the end** (no survivor bias). Mean of 5 fresh seeds never used for tuning. Full tables (queues, max wait, throughput, permissive-left mode): [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).</sub>

**Emergency vehicle** (4-way, protected left): under fixed-time an ambulance needs 29–46 s and had to run a red light in 7–9 of 12 runs; with the smart controller it needs ≈20–23 s, stops < 1.1 s and never runs a red light.

**Safety:** across every benchmark and stress run, two conflicting movements were *never* green (or yellow) at the same time. This is checked at the signal level every 0.1 s, and as box occupancy.

### Worst case: random heavy traffic vs the *best* fixed plan

The 35/12 s baseline is easy to beat. A fairer opponent is a fixed plan **tuned for the exact demand of each run**: Webster splits, the best of 4 cycle lengths, or the Iran plan if that is better. Real fixed plans never know the demand this well.

The test uses random Mashhad-like conditions: unbalanced and tidal demand, rush-hour peak, platoons, random turning shares, 15–30 % motorcycles, cameras that miss 4–20 % of vehicles, a blocked lane, a 4-minute sensor outage, and ambulances. It is run on **60 heavy-traffic runs (900–1150 veh/h) that were never used for tuning**:

| | mean | median | worst 10 % | worst run | runs ≥ 30 % |
|---|---:|---:|---:|---:|---:|
| v2 vs best fixed plan | **34 %** | **35 %** | 16 % | −2.5 % (2×2 grid near gridlock) | 37 / 60 |
| v1 (previous) vs best fixed plan | 14 % | 13 % | −3 % | −12 % | 5 / 60 |
| v2 vs current Iran plan | **44 %** | | | | |

On the separate 150-run stress set (all loads), v2 is 33 % better than the tuned plan on average. At loads ≥ 900 it is 34 % better, and every one of those runs is at least 15 % better. Details: [`docs/STRESS.md`](docs/STRESS.md).

## Screenshots

| | |
|---|---|
| ![side by side](docs/assets/hero.png) | ![emergency](docs/assets/side-by-side.png) |
| ![metrics](docs/assets/metrics.png) | ![decisions](docs/assets/decisions.png) |
| ![tee](docs/assets/layout-tee.png) | ![corridor](docs/assets/layout-corridor.png) |

## How the adaptive controller works

Every second, at every intersection, four layers run (this is also the proposed real-world architecture):

```
sensors ─► Perception ─► Decider ─► Safety kernel ─► signal
 (camera/loop)  queues+confidence  pressure + gap-out   the only door to the lights
                     ▲                  ▲                       │
                     │            emergency priority            ▼
                Watchdog ◄── low confidence ──► fall back to the fixed plan
```

1. **Perception.** Per approach: vehicles within 130 m (stopped = 1, moving = 0.6), those within 60 m of the stop line counted separately, left-lane and through-lanes measured separately. A confidence value (0–1) is produced; sensor faults drop it.
2. **Pressure** of a movement group  
   `pressure = observed queue + 0.3·(vehicles approaching from the upstream neighbour) − downstream-spillback penalty + max_wait/25`  
   A phase's pressure is the sum over the movements it serves (Max-Pressure with neighbour messages à la SURTRAC and a fairness term).
3. **Decision (v2).**
   * **Phases.** Besides the 4 standard phases (N-S through, N-S left, E-W through, E-W left), each approach also has a **single-approach phase**: all of its movements together (through + right + left). This is the dual-ring/NEMA idea. It lets one heavy or tidal direction run while its opposite, which may be light, stops.
   * **Candidates.** For every other phase, the controller compares the pressure of the movements a switch would **start** with the pressure of the movements it would **stop**. Movements green in both phases are ignored, because they stay green (*overlap*).
   * **A switch is requested when any of these holds:**
     * **gap-out:** every movement that would stop has had no vehicle within 60 m for 2 s, and the start pressure > 0.8 (left only: > 2.7);
     * **pressure:** start > 4 × stop + 4;
     * **max green:** green ≥ 68 s (left 23 s);
     * **anti-starvation:** a vehicle has waited ≥ 130 s, and the current green is ≥ 30 s.
   * **Choice.** Among the qualifying phases, the one with the largest start − stop wins. Phase order is not fixed, and empty phases are skipped.
   * **Old version.** The previous algorithm (v1) is still available with `{ algo: 'v1' }`. Permissive-left layouts always use v1.
4. **Safety kernel (the only way to the lights).** Minimum green 13 s through / 10 s left (5 s for emergency), 3 s yellow always for every movement that stops. **Overlap:** a movement that is green in both the old and the next phase stays green; the next phase can only be changed during yellow/all-red if it keeps every such movement. **Dynamic all-red:** nominal 2 s, but ≥ 1 s once the sensor confirms the box is empty. A conflict matrix derived from path geometry, and "don't block the box" at the exit.
5. **Emergency priority.** Detection by signed GPS (≤ 230 m) or an AND-gate of sight + sound (≤ 110 m). The phase that serves that vehicle's movement is requested → yellow → all-red → green, held until it clears (max 45 s), then normal control resumes. Several emergency vehicles: rank (ambulance = fire > police), then proximity.
6. **Watchdog.** Confidence < 0.5 for 3 s → fixed-time plan; 10 healthy seconds → adaptive again.

**Baseline ("current Iran").** Fixed cycle N-S through 35 s → left arrow 12 s → E-W through 35 s → left arrow 12 s, 3 s yellow + 2 s all-red, countdown timers. An emergency vehicle stopped > 5 s at a red light crosses carefully (counted as a risky red-light run). All timings are adjustable in the UI.

### What each part is worth (ablation)

These are gains vs the **best tuned fixed plan**, on 60 held-out heavy random runs:

| Variant | mean | worst 10 % | runs worse than fixed |
|---|---:|---:|---:|
| v2 full | **34 %** | **16 %** | 1 / 60 |
| without single-approach phases | 17 % | 4 % | 3 |
| without overlaps | 26 % | 7 % | 3 |
| with the old switching ratio (2.2) | 31 % | 12 % | 1 |
| v1 (previous algorithm) | 14 % | −3 % | 7 |

On the clean, symmetric benchmark (vs the 35/12 s plan, see `docs/BENCHMARKS.md`), dynamic all-red is the largest single part. Single-approach phases matter little there, because demand is balanced.

Single-approach phases explain most of the gain. A tuned fixed plan **could also use them**, but Mashhad's current plans do not. So part of the 34 % comes from a better phase structure, not only from being adaptive.

## Limitations (please read)

* **Not calibrated to real Mashhad data.** Only the *relative* numbers on identical traffic are meaningful. The baseline timings (35/12 s) are assumptions — replace them with a real intersection's plan.
* No pedestrians, double parking, lane-less heterogeneous traffic or driver behaviour (13 % motorcycles exist, but they are lane-based).
* Sensors are idealised (96 % detection with simple noise).
* "Max wait of one vehicle" can be **worse** than fixed-time in some cases (a fairness/average trade-off) — see `docs/BENCHMARKS.md`.
* Beyond physical capacity both controllers queue. In heavy random traffic v2 is **not** 30 % better in every run: about 1 in 3 heavy runs gain less than 30 %, the T-junction averages 20 %, and one near-gridlock grid run was 2.5 % worse.
* Ambulances stuck in a queue longer than the modelled 125 m road wait outside the detection area (worst case ~9 min in heavy runs, for every controller). Real fix: detect them further upstream via GPS/LoRa (EVP-12).

## Run it

Node ≥ 18, no dependencies.

```bash
git clone https://github.com/alireza-taheriF/smart-traffic-lab.git
cd smart-traffic-lab
npm test            # 12 tests: safety, determinism, ambulance, watchdog, ≥40 % gain
npm run build       # builds docs/index.html (self-contained page)
npm run serve       # http://localhost:8080
npm run bench       # quick benchmark
npm run bench:all   # full matrix + ablation + emergency + docs/BENCHMARKS.md
```

```
src/traffic-core.js      pure core: network, vehicles, perception, decider, safety kernel, emergency, watchdog
web/lab.template.html    canvas UI (no dependencies)
docs/index.html          build output (GitHub Pages)
bench/                   run.js (matrix), ablation.js, emergency.js
tests/core.test.js       tests
scripts/                 build, report, capture (screenshots + video via Playwright)
```

### Towards the real world
The core is independent of the page. `perceive()` → an edge box next to the controller (camera/radar/loops); the decider → a service on the same box; `request()` → a safety module in the command path; output → NTCIP 1202 to the controller. Suggested roll-out: **1) observe-only** (compute decisions and compare with the real controller), **2) advisory**, **3) direct control** with a hardware watchdog.

## Roadmap
- [ ] Calibrate with real Mashhad counts and signal plans
- [ ] Pedestrians and lane-less motorcycles
- [ ] RL decider (same safety kernel + action mask)
- [ ] SUMO bridge for independent validation

## License
MIT
