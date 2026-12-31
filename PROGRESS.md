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
- [x] Several full days of recorded history: 73,401 records since 2026-12-26 (checked 2026-12-30)

Done when: a restart loses nothing and the summary matches a hand-checked sample.

## Week 3: website
- [x] Delay summary by hour of day
- [x] Route, direction and stop pickers
- [x] Live map, arrivals list, delay chart (by hour and by day), last-updated time
- [x] Loading, empty, outdated and error states; works at phone width
- [x] Checked in a browser with live data; the chart was checked with made-up history
- [x] Rechecked the chart with several days of real history (2026-12-30)

Done when: a stranger can pick a route and explain what each section shows.

## Week 4: launch
- [x] Final name chosen: BusLag
- [x] USPTO search for BusLag: nothing blocking found (not legal clearance)
- [x] Backup command, tested while the database is being written to
- [x] Hosting files and deployment guide written
- [x] Automatic tests and container check pass on GitHub
- [x] Deployed to https://buslag.fly.dev with a persistent disk (2026-12-27); local history merged in
- [x] Website redesigned for people in a rush: next bus first, one-tap choices, remembered stop, nearest stop
- [x] Site stayed up for its first 68 hours (checked 2026-12-29)
- [x] Fixed: buses just before 3 AM were compared with the previous day's schedule, about 24 hours off
- [x] Deployed the redesign and that fix, and removed the 180 wrong records (2026-12-29)
- [x] New visual design: larger map, arrival cards, delay headline numbers; checked in Chrome and in Safari on a simulated iPhone
- [x] Deployed the new visual design (2026-12-29)
- [x] No wrong-day records after the first night with the fix (checked 2026-12-30)
- [x] Made the purpose clear: headline, menu, labeled pickers, "What is BusLag?" section (2026-12-30)
- [ ] Try the site on a real iPhone, including "Nearest stop" (works on a simulated one)
- [ ] 3-5 people try it; fix the top confusions
- [x] README with screenshots and architecture diagram; interview notes
- [x] Fly usage: $0.22 in the first 3 days, about $2.30 a month (estimate), within the $5 included

Done when: the public URL stays up for 48 hours with the collector running.
