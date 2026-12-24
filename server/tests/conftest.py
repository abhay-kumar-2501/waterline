import sys
from datetime import datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

from wcc import taxdates  # noqa: E402
from wcc.db import Store  # noqa: E402


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    """Every test runs at 11:00 on Monday 2026-06-15 in New York unless it moves the clock."""

    def move(*when):
        monkeypatch.setattr(taxdates, "now_ny", lambda: datetime(*when, tzinfo=taxdates.NY))

    move(2026, 6, 15, 11)
    return move


@pytest.fixture
def store():
    s = Store()
    yield s
    s.close()
