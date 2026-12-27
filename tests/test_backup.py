import sqlite3
from datetime import datetime, timedelta

import pytest

from app.backup import KEEP, back_up
from app.history import History

NOW = datetime(2026, 12, 27, 12, 0)


@pytest.fixture
def database(tmp_path):
    path = tmp_path / "live.db"
    History(path)
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO predictions VALUES ('1','2026-12-27','t','s',1,'Stop',0,60,120,100)")
    return path


def test_backup_taken_while_the_server_is_writing_can_be_restored(database, tmp_path):
    writer = sqlite3.connect(database)
    writer.execute("UPDATE predictions SET predicted_time = 999")  # not committed yet
    copy = back_up(database, tmp_path / "backups", NOW)
    writer.rollback()
    writer.close()

    restored = History(copy)
    assert restored.last_collected("1").timestamp() == 100
    with sqlite3.connect(copy) as db:
        assert db.execute("SELECT predicted_time FROM predictions").fetchall() == [(120,)]


def test_only_the_newest_backups_are_kept(database, tmp_path):
    made = [back_up(database, tmp_path / "b", NOW + timedelta(days=d)) for d in range(KEEP + 2)]
    assert sorted((tmp_path / "b").iterdir()) == made[-KEEP:]


def test_missing_database_is_an_error_not_an_empty_backup(tmp_path):
    with pytest.raises(FileNotFoundError):
        back_up(tmp_path / "nope.db", tmp_path / "b", NOW)
    assert not (tmp_path / "nope.db").exists()
