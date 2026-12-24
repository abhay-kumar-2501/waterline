"""DuckDB access. One process, one connection, a lock around it."""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from importlib import resources
from pathlib import Path
from typing import Any

import duckdb


class Store:
    def __init__(self, path: str | Path = ":memory:"):
        self._lock = threading.RLock()
        if str(path) != ":memory:":
            # Owner-only, set before connecting: DuckDB keeps recent rows in a separate
            # write-ahead log that it deletes and recreates, so chmod cannot cover it.
            os.umask(0o077)
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        # Never fetch extensions: the database must not open network connections.
        self._con = duckdb.connect(str(path), config={"autoinstall_known_extensions": "false"})
        if str(path) != ":memory:":
            os.chmod(path, 0o600)
        self._con.execute("SET TimeZone = 'UTC'")
        self._con.execute(resources.files("wcc").joinpath("schema.sql").read_text())

    @contextmanager
    def tx(self) -> Iterator[duckdb.DuckDBPyConnection]:
        """Exclusive access inside a transaction. Nested use joins the outer one."""
        with self._lock:
            if getattr(self, "_depth", 0):
                yield self._con
                return
            self._depth = 1
            self._con.execute("BEGIN")
            try:
                yield self._con
                self._con.execute("COMMIT")
            except BaseException:
                self._con.execute("ROLLBACK")
                raise
            finally:
                self._depth = 0

    def rows(self, sql: str, params: list[Any] | None = None) -> list[dict[str, Any]]:
        with self._lock:
            cur = self._con.execute(sql, params or [])
            names = [d[0] for d in cur.description]
            return [dict(zip(names, r, strict=True)) for r in cur.fetchall()]

    def one(self, sql: str, params: list[Any] | None = None) -> dict[str, Any] | None:
        found = self.rows(sql, params)
        return found[0] if found else None

    def close(self) -> None:
        with self._lock:
            self._con.close()
