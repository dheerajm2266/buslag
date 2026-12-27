# Progress

Pace: 10-15 hours a week for four weeks.

## Week 1: live backend
- [x] `/health`, `/routes`, `/routes/{id}/vehicles`, `/routes/{id}/predictions`
- [x] 15-second cache, clean 503 when MBTA fails
- [x] Tests pass; checked against live MBTA data on routes 1, 28 and 66 (2026-12-26)
- [x] First commit
- [x] GitHub repository
- [x] MBTA API key in `.env`

## Week 2: history
- [x] SQLite table and collector, one MBTA request per route per minute
- [x] No duplicates: one row per route + service date + trip + stop visit, updated to the latest prediction
- [x] Predicted delay = predicted time - scheduled time, only when both exist
- [x] Daily summary endpoint
- [x] 7-minute live run (2026-12-27): 925 rows, no errors, summary matched a separate recalculation
- [ ] Several full days of recorded history

Done when: a restart loses nothing and the summary matches a hand-checked sample.

## Week 3: website
- [ ] Delay summary by hour of day, for the chart
- [ ] Route dropdown, Leaflet map, arrivals list, Chart.js delay chart, last-updated time
- [ ] Loading, empty, stale and error states; usable on a phone

Done when: a stranger can pick a route and explain what each section shows.

## Week 4: launch
- [ ] Final name chosen (blocks launch)
- [ ] Deploy with persistent disk, backups and automated tests on GitHub
- [ ] 3-5 people try it; fix the top confusions
- [ ] README with screenshots and architecture diagram; interview notes

Done when: the public URL stays up for 48 hours with the collector running.
