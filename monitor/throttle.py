"""Rate limiting for LinkedIn requests.

Two protections, both persisted in linkedin_throttle_state.json so they
work across separate runs (Task Scheduler starts a new process each time,
and the india / international groups can fire close together):

1. Spacing: every request waits until at least a randomized minimum gap has
   passed since the previous request (from any run).
2. Cooldown: if LinkedIn keeps answering 429 after all retries, a cooldown
   is recorded and further requests are skipped until it expires, rather
   than hammering an endpoint that has already blocked us.
"""

import os
import json
import time
import random
import logging

from monitor.config import BASE_DIR

log = logging.getLogger("job_monitor")

STATE_PATH = os.path.join(BASE_DIR, "linkedin_throttle_state.json")


class LinkedInRateLimited(Exception):
    """LinkedIn is blocking us (429 persisted through retries, or cooldown active)."""


def _load() -> dict:
    try:
        with open(STATE_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, ValueError, OSError):
        return {}


def _save(state: dict) -> None:
    try:
        tmp = STATE_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f)
        os.replace(tmp, STATE_PATH)
    except OSError as exc:
        log.warning("Could not save LinkedIn throttle state: %s", exc)


def check_cooldown() -> None:
    """Raise LinkedInRateLimited if a cooldown from an earlier block is still active."""
    remaining = _load().get("cooldown_until", 0) - time.time()
    if remaining > 0:
        raise LinkedInRateLimited(f"LinkedIn cooldown active for another {remaining / 60:.1f} min")


def wait_for_slot(min_delay: float, max_delay: float) -> None:
    """Sleep until a randomized gap of min_delay..max_delay seconds has passed
    since the last LinkedIn request, then record this request.
    """
    state = _load()
    gap = random.uniform(min_delay, max_delay)
    wait = state.get("last_request", 0) + gap - time.time()
    if wait > 0:
        log.info("LinkedIn throttle: waiting %.1fs before next request.", wait)
        time.sleep(wait)
    state["last_request"] = time.time()
    _save(state)


def start_cooldown(minutes: float) -> None:
    state = _load()
    state["cooldown_until"] = time.time() + minutes * 60
    _save(state)
    log.error("LinkedIn is rate limiting us. Pausing all LinkedIn requests for %.0f minute(s).", minutes)


def clear_cooldown() -> None:
    state = _load()
    if state.pop("cooldown_until", None) is not None:
        _save(state)
