# Stress test: random "Mashhad-like" conditions

`node bench/stress.js 150 5000` → `results/stress.json` (150 runs, 300 s warm-up + 1800 s measured per run).

Each run draws its own random conditions:
- **Demand:** 350–1150 veh/h on main entries, side roads at 30–90 %, one direction up to 1.5× heavier (tidal), a rush-hour bump at a random time.
- **Arrivals:** platoons from upstream signals (on/off arrivals up to ±60 %).
- **Traffic mix:** left-turn share 10–35 % and right-turn share 10–25 % per entry; 15–30 % motorcycles.
- **Camera:** misses 4–20 % of vehicles, plus a random over- or under-count.
- **Disturbances:** in half the runs a car stops in the curb lane 25 m before the stop line for 2 min. In 30 % of runs all sensors fail for 4 min.
- **Emergency vehicles:** 2 ambulances per run.
- **Layouts:** 4-way 79 runs, corridor 30, T-junction 25, 2×2 grid 16 (protected left).

Both baselines see the identical vehicle stream:
- **Iran plan:** the current fixed plan, 35 s through / 12 s left.
- **Tuned fixed:** a fixed plan tuned *for that run's true demand*. Splits come from Webster, the best of 4 cycle lengths is kept, and the Iran plan is kept too if it is better. This is an optimistic baseline: a real fixed plan never knows the demand this well.

## Results (reduction of mean stopped time per vehicle, all vehicles incl. still-queued)

| Subset | n | vs Iran plan: mean | median | worst 10 % | vs tuned fixed: mean | median | worst 10 % | runs worse than tuned |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| All | 150 | 46 % | 50 % | 18 % | 20 % | 18 % | 3 % | 9 |
| 4-way | 79 | 44 % | 49 % | 16 % | 13 % | 15 % | 0 % | 7 |
| Corridor | 30 | 54 % | 56 % | 37 % | 23 % | 22 % | 10 % | 0 |
| T-junction | 25 | 41 % | 50 % | 7 % | 39 % | 40 % | 7 % | 2 |
| Grid 2×2 | 16 | 48 % | 48 % | 42 % | 18 % | 15 % | 8 % | 0 |
| Load < 600 | 50 | 55 % | 55 % | 45 % | 23 % | 20 % | 7 % | 0 |
| Load 600–900 | 69 | 49 % | 51 % | 27 % | 22 % | 22 % | 6 % | 2 |
| Load ≥ 900 | 31 | 27 % | 21 % | 5 % | 9 % | 7 % | −5 % | 7 |
| Lane blocked | 76 | 45 % | 48 % | 16 % | 19 % | 18 % | 4 % | 5 |
| Sensor outage | 47 | 42 % | 49 % | 10 % | 16 % | 15 % | 3 % | 4 |

Mean stopped time per vehicle across all runs: Iran plan 95 s, tuned fixed 67 s, adaptive 56 s.

### Other results
- **Safety:** 0 conflicting greens and 0 red-light runs by the adaptive controller, in all 150 × 5 simulations.
- **Ambulances (298 trips):**
  - Iran plan: mean 61.5 s, 90th percentile 112 s, 183 risky red-light crossings.
  - Adaptive: mean 32.8 s, 90th percentile 43 s, no red-light crossings.
- **Throughput:** adaptive 2952 veh/h vs 2849 veh/h for the Iran plan.

## Honest reading
- About half of the headline 50 % gain comes from the current plan being badly matched to demand. Against a well-tuned fixed plan the adaptive controller still wins in 141 of 150 runs, by about **20 % on average**.
- **Weak spot: heavy load (≥ 900 veh/h per main entry).** The gain shrinks to about 9 % against the tuned plan. In 7 of 31 such runs the adaptive controller was worse, by up to 11 %.
- **Long maximum waits:**
  - 22 runs had a vehicle waiting over 5 min. The tuned plan had 20 such runs and the Iran plan 75.
  - The worst was 903 s, in the 2×2 grid at 865 veh/h. That is spillback crawl in an overloaded network, not a skipped phase.
- **Still not modelled:** pedestrians, illegal U-turns and lane changes, buses, real Mashhad geometry and counts. Only a field pilot with logged camera data can confirm real-world performance.
