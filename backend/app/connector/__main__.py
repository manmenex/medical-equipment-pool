"""python -m app.connector --once | --loop

Exit codes: 0 ok, 1 error, 2 refused (NSMART_CONNECTOR_ENABLED is not true).
--loop runs a pass every interval, only inside the configured days/hours."""
import argparse
import logging
import sys
import time
from datetime import datetime, timezone

from app.connector.config import ConnectorConfigError, load_config
from app.connector.mep_client import MepClient
from app.connector.html_source import HtmlNsmartSource
from app.connector.runner import run_pass

logger = logging.getLogger("nsmart_connector")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m app.connector")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--once", action="store_true")
    g.add_argument("--loop", action="store_true")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    # One line per HTTP request (hundreds per pass) buried the pass summary.
    for noisy in ("httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    try:
        cfg = load_config()
    except ConnectorConfigError as e:
        logger.error("config: %s", e)
        return 1
    if not cfg.enabled:
        logger.error("NSMART_CONNECTOR_ENABLED is not true; refusing to run")
        return 2

    def one() -> bool:
        source = HtmlNsmartSource(cfg.nsmart_base_url, cfg.nsmart_username, cfg.nsmart_password,
                                  year=cfg.pmcal_year, verify_tls=cfg.verify_tls)
        mep = MepClient(cfg.mep_api_url, cfg.mep_api_key)
        try:
            rep = run_pass(source, mep, host=cfg.host, batch_size=cfg.batch_size)
        finally:
            source.close()
            mep.close()
        logger.info("pass: devices_ok=%s pmcal_ok=%s counts=%s errors=%s",
                    rep.devices_ok, rep.pmcal_ok, rep.counts, rep.errors)
        return rep.devices_ok and rep.pmcal_ok

    if args.once:
        return 0 if one() else 1
    while True:
        if cfg.schedule.in_window(datetime.now(timezone.utc)):
            one()
        time.sleep(cfg.schedule.interval_seconds)


if __name__ == "__main__":
    sys.exit(main())
