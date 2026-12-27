# Deploying BusLag to Fly.io

Live at https://buslag.fly.dev since 2026-12-27: one 256 MB machine and a 1 GB disk in `iad`.
The first deployment was made from Fly's website; the steps below do the same from a terminal.

[Fly's prices](https://docs.fly.io/about/pricing) on 2026-12-26 put this at about $2.40/month, within
the $5 of monthly usage on the free plan. Going over $5 bills the whole month. Without a card, Fly
stops machines after 5 minutes.

## Deploying from scratch
1. Install Fly's tool and sign in: `brew install flyctl`, then `fly auth login`
2. Reserve the name: `fly apps create buslag`. If it is taken, pick another and change `app` in `fly.toml`
3. Send the MBTA key without showing it: `grep '^MBTA_API_KEY=' .env | fly secrets import`
4. Deploy exactly one machine: `fly deploy --ha=false`
5. Check it: `fly status`, `fly logs`, then open `https://buslag.fly.dev`

`--ha=false` matters. Without it Fly may add a second machine, which would have its own separate
history and cost more.

Changing a secret does not start a stopped machine. If the site is down afterwards, run
`fly machine list`, then `fly machine start <id>`.

To publish a new version, run step 4 again from an up-to-date `main`.

## Backups
| What | When | Kept |
|---|---|---|
| Fly's disk snapshots | Daily, automatic | 14 days |
| `python -m app.backup` | When you run it | Newest 3, in `backups/` beside the database |

Snapshots live at Fly, and the second kind sits on the same disk as the database. So download a
copy now and then:

    fly ssh console -C "python -m app.backup"
    fly ssh sftp get /data/backups/<name it printed>

On your Mac, run `.venv/bin/python -m app.backup`.

## Restoring on your Mac
1. Stop the server.
2. Move `data/buslag.db` aside, along with `data/buslag.db-wal` and `data/buslag.db-shm` if they exist.
   Leaving those two behind can damage the restored database.
3. Copy the backup to `data/buslag.db` and start the server.
