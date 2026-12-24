"""python -m wcc         run the app on http://127.0.0.1:8787
python -m wcc scan    refresh prices, scan once and exit (for cron)
"""

from __future__ import annotations

import asyncio
import logging
import sys

from .config import settings


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("presidio-analyzer").setLevel(logging.ERROR)
    if sys.argv[1:] == ["scan"]:
        from .api import Feeds, Hub
        from .db import Store

        store = Store(settings.db_path)
        feeds = Feeds(store, Hub(), settings)
        if not settings.offline:
            asyncio.run(feeds.refresh_prices())
            if feeds.price_error:
                print(f"Prices not updated: {feeds.price_error}", file=sys.stderr)
        done = asyncio.run(feeds.scan("daily"))
        print(f"Scanned {done['households']} households for a sale on {done['as_of']}: {done['findings']} findings.")
        store.close()
        return
    if sys.argv[1:]:
        sys.exit(__doc__)
    import uvicorn

    from .api import create_app

    if not settings.web_dir.is_dir():
        sys.exit("The web app is not built. Run: npm --prefix web ci && npm --prefix web run build")
    # Loopback only, by design: there is no login.
    uvicorn.run(create_app(), host="127.0.0.1", port=settings.port, access_log=False)


if __name__ == "__main__":
    main()
