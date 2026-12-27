"""Make a safe copy of the database, even while the server is writing to it.

Run: python -m app.backup
"""

import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from app.config import Settings

KEEP = 3


def back_up(database: Path, folder: Path, now: datetime) -> Path:
    if not database.exists():
        raise FileNotFoundError(f"No database at {database}")
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"buslag-{now:%Y%m%d-%H%M%S}.db"
    unfinished = target.with_suffix(".partial")
    unfinished.unlink(missing_ok=True)

    # A plain file copy could catch a half-finished write; SQLite's own backup cannot.
    with closing(sqlite3.connect(database)) as source, closing(sqlite3.connect(unfinished)) as copy:
        source.backup(copy)
        if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("The backup is damaged; older backups were kept.")
    unfinished.rename(target)

    # Only now that the new copy is known to be good, remove the oldest ones.
    for old in sorted(folder.glob("buslag-*.db"))[:-KEEP]:
        old.unlink()
    return target


if __name__ == "__main__":
    path = Settings().database_path
    print(back_up(path, path.parent / "backups", datetime.now(timezone.utc)))
