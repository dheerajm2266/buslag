# Preflight assessment (checked 2026-12-26)

Research notes, not legal advice.

## MBTA data
The [MassDOT Developers License Agreement](https://cdn.mbta.com/sites/default/files/2023-08/mbta-massdot-develop-license-agreement.pdf)
(dated 2009-11-13) is the version linked from MBTA's [V3 API page](https://www.mbta.com/developers/v3-api).

| Topic | Finding |
|---|---|
| Publish / redistribute | Allowed: non-exclusive, limited, revocable right to use, reproduce and redistribute (3.1) |
| Combine with other data | Allowed (4.2) |
| Commercial use | **Not mentioned.** Neither forbidden nor expressly allowed |
| Storage | Not mentioned; no retention limit stated |
| Attribution | Must clearly acknowledge MassDOT as provider (4.1) |
| Branding | No MassDOT/MBTA logos or trademarks; no implied partnership (4.1) |
| Claims | No guarantees about the data to others; do not misrepresent it or claim to own it (4.1) |
| Risk | Terms can change, and data can stop, without notice (5.1, 5.3) |

MBTA's separate [website Terms of Use](https://www.mbta.com/policies/terms-use) restrict commercial
use of its website and apps. They do not mention the API, and the developer pages point to the license
above instead. **Before charging money, get written confirmation from MBTA that commercial use is fine.**

API limit: 20 requests/minute without a key, 1,000 with a free one.
[Display guidelines](https://www.mbta.com/developers/real-time-display-guidelines): hide predictions
whose departure time is missing or past.

## Name
**BusLag** (chosen 2026-12-27). A quick screen found no matching US App Store app or web result, and
buslag.com was not registered. A [USPTO](https://tmsearch.uspto.gov/) search the same day found nothing
for "buslag". The only mark found combining both words was LAG BUS, an abandoned application from a
Belgian bus maker. This is not a trademark clearance: **ask a trademark lawyer before charging money.**

The working title, MetroPulse, was dropped because it is the name of
[WMATA's official transit app](https://www.wmata.com/initiatives/metro-pulse.html).

## Maps
| Provider | Commercial use | Notes |
|---|---|---|
| [OSM tiles](https://operations.osmfoundation.org/policies/tiles/) | Not banned, but access can be withdrawn at any time | No key; good for development and a small beta |
| [CARTO](https://carto.com/basemaps) | Free to 1M tiles/month | Free key; next tier is $500/month |
| [OpenFreeMap](https://openfreemap.org/) | Free | No SLA; needs a MapLibre plugin for Leaflet |

All need visible attribution. Plan: OSM first, CARTO before any commercial launch. Keep the tile URL configurable.

## Hosting (one always-on process, 3 GB disk)
| Host | Monthly | Notes |
|---|---|---|
| [Fly.io](https://docs.fly.io/about/pricing) 256 MB | about $2.66 | Free plan covers $5 of usage/month with a card; above $5 the whole month is billed |
| Fly.io 512 MB | about $4.16 | Same |
| [Railway](https://docs.railway.com/pricing/plans) Hobby | about $5-6 | |
| [Render](https://render.com/pricing) | $7.75 | Its free tier sleeps and loses SQLite data |
| [PythonAnywhere](https://www.pythonanywhere.com/pricing/) | $10 | |

Everything else is $0: MBTA key, SQLite, GitHub, map tiles. A domain is optional.
Recheck prices before deploying.
