# Stress test: random "Mashhad-like" conditions

Two test sets, both with conditions drawn at random for every run:
- `node bench/stress.js 150 5000` → `results/stress.json`: all loads, 150 runs.
- `node bench/dev.js 7000 30` and `node bench/dev.js 7030 30` → `results/heavy-heldout.json`: heavy traffic only, 60 runs.

Each run lasts 300 s warm-up plus 1800 s measured. The conditions are:
- **Demand:** 350–1150 veh/h on the main entries. Side roads carry 30–90 % of that. One direction can be up to 1.5× heavier (tidal flow). A rush-hour peak arrives at a random time.
- **Arrivals:** platoons from upstream signals, with arrival rate swinging up to ±60 %.
- **Traffic mix:** per entry, 10–35 % turn left and 10–25 % turn right. 15–30 % of vehicles are motorcycles.
- **Camera:** misses 4–20 % of vehicles, plus a random over- or under-count.
- **Lane blockage:** in half the runs, a car stops in the curb lane 25 m before the stop line for 2 min.
- **Sensor outage:** in 30 % of runs, all sensors fail for 4 min.
- **Emergency vehicles:** 2 ambulances per run.
- **Layouts:** 4-way, 3-junction corridor, T-junction and 2×2 grid, all with protected left turns.

## Opponents
Both opponents see the identical vehicle stream.
- **Iran plan:** fixed, 35 s through / 12 s left.
- **Best fixed plan:** tuned *for that run's true demand*.
  - Webster splits are computed for 4 cycle lengths (0.8×, 1×, 1.25×, 1.6× the Webster cycle).
  - The best of those, or the Iran plan if it is better, is kept.
  - This opponent is stronger than any real fixed plan, which never knows the demand exactly.

## No tuning leakage
- v2 was tuned only on the heavy runs with seeds 9000–9039 (`bench/dev.js 9000 40`).
- The 60 heavy runs above use seeds 7000–7059. They were run once, after tuning was frozen.
- The 150-run set uses seeds 5000–5149 and was never used for tuning either.

## Results: heavy traffic (900–1150 veh/h), 60 held-out runs

The numbers are the reduction in mean stopped time per vehicle, counting every vehicle, including those still queued at the end.

| Controller | vs best fixed: mean | median | worst 10 % | worst run | runs ≥ 30 % | runs worse than fixed |
|---|--:|--:|--:|--:|--:|--:|
| **v2** | **34 %** | **35 %** | **16 %** | −2.5 % | 37 / 60 | 1 |
| v1 (previous) | 14 % | 13 % | −3 % | −12 % | 5 / 60 | 7 |

- v2 vs the Iran plan: 44 % mean reduction.
- Mean stopped time per vehicle: Iran plan 186 s, best fixed 157 s, v2 107 s.
- v2 by layout:

  | Layout | mean | worst run |
  |---|--:|--:|
  | Corridor | 45 % | 25 % |
  | 4-way | 36 % | 14 % |
  | 2×2 grid | 35 % | −2 % |
  | T-junction | 20 % | 6 % |

## Results: all loads, 150 runs

| Subset | n | v2 vs Iran: mean | v2 vs best fixed: mean | median | worst 10 % | worst run | v1 vs best fixed: mean |
|---|--:|--:|--:|--:|--:|--:|--:|
| All | 150 | 55 % | **33 %** | 31 % | 12 % | −3 % | 20 % |
| Load < 600 | 50 | 55 % | 25 % | 23 % | 4 % | −3 % | 23 % |
| Load 600–900 | 69 | 59 % | 38 % | 36 % | 23 % | 10 % | 22 % |
| Load ≥ 900 | 31 | 47 % | **34 %** | 33 % | 22 % | **15 %** | 9 % |
| 4-way | 79 | 55 % | 29 % | 29 % | 10 % | −3 % | 13 % |
| Corridor | 30 | 60 % | 32 % | 30 % | 9 % | 6 % | 23 % |
| T-junction | 25 | 50 % | 48 % | 53 % | 17 % | 15 % | 39 % |
| Grid 2×2 | 16 | 55 % | 29 % | 32 % | 11 % | 9 % | 18 % |
| Lane blocked | 76 | 53 % | 30 % | 29 % | 10 % | −1 % | 19 % |
| Sensor outage | 47 | 51 % | 27 % | 28 % | 9 % | −3 % | 16 % |

- **Mean stopped time per vehicle:** Iran plan 95 s, best fixed 67 s, v1 56 s, v2 44 s.
- **Longest single wait:** Iran plan 1440 s, best fixed 536 s, v1 903 s, v2 470 s. Runs where some vehicle waited over 5 min: 20 with the best fixed plan, 22 with v1, 14 with v2.
- **Throughput:** 2849 veh/h with the Iran plan, 3008 veh/h with v2.
- **Ambulances (298 trips):**
  - Iran plan: mean 61.5 s, 90th percentile 112 s, 183 risky red-light crossings.
  - v2: mean 29.3 s, 90th percentile 42 s, no red-light crossings.

## Safety
There were 0 conflicting green/yellow signals and 0 vehicles in conflicting paths inside the box, in every run of both sets and in every benchmark. The signal-level check runs every 0.1 s. v2 also never runs a red light.

## Honest reading
- The original goal was "at least 30 % better than the best current plan in the worst conditions":
  - **Met on average** in heavy traffic: 34 % on the held-out heavy runs, and 34 % on the load ≥ 900 subset of the 150-run set.
  - **Not met in every run:** 23 of the 60 heavy runs gain less than 30 %. The T-junction averages only 20 %. One 2×2 grid run near gridlock is 2.5 % worse.
  - Near physical capacity no signal plan can help much, because the road simply cannot carry more cars.
- **Where the gain comes from (ablation, heavy held-out runs):**
  - Most of it comes from **single-approach phases**: without them v2 drops to 17 %.
  - **Overlaps** come next: without them v2 drops to 26 %.
  - A fixed plan could also use single-approach phases. Mashhad's current plans do not, so part of the gain is a better phase structure, not only adaptivity.
- **At light load (< 600 veh/h)** the gain over a tuned plan is 25 % on average. Two runs are within 3 % of the fixed plan.
- **Ambulances behind queues** longer than the modelled 125 m road wait outside the detection area. This happens with every controller, at worst about 9 minutes. GPS/LoRa detection further upstream (EVP-12) is the real fix.
- **Not modelled:** pedestrians, illegal U-turns and lane changes, buses, and real Mashhad geometry and counts. A field pilot with logged camera data is required before any real-world claim.
