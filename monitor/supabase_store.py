"""Supabase storage backend (drop-in alternative to sheets.py). Uses plain
`requests` against the PostgREST API, so there are no new dependencies."""

import re
import logging
from datetime import datetime, timedelta, timezone

import requests

log = logging.getLogger("job_monitor")
CHUNK = 100


def _headers(cfg: dict, extra: dict = None) -> dict:
    key = cfg["supabase"]["service_role_key"]
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    h.update(extra or {})
    return h


def _url(cfg: dict) -> str:
    return cfg["supabase"]["url"].rstrip("/") + "/rest/v1/jobs"

_HYBRID = re.compile(r"\bhybrid\b", re.I)
_REMOTE = re.compile(r"\bremote(ly)?\b|\bwork from home\b|\bwfh\b", re.I)


def detect_work_mode(title: str, location: str) -> str:
    """Best-effort guess from the title/location (LinkedIn's search results have no work-type field).
    Anything without a Remote/Hybrid hint is shown as On-site."""
    text = f"{title} {location}"
    if _HYBRID.search(text):
        return "Hybrid"
    if _REMOTE.search(text):
        return "Remote"
    return "On-site"


def get_new_jobs(cfg: dict, jobs: list[dict]) -> list[dict]:
    """Return jobs whose job_id is not yet in the table (call BEFORE shortening links)."""
    ids = [j["job_id"] for j in jobs]
    existing = set()
    for i in range(0, len(ids), CHUNK):
        part = ids[i:i + CHUNK]
        r = requests.get(_url(cfg), headers=_headers(cfg), timeout=30,
                         params={"select": "job_id", "job_id": f"in.({','.join(part)})"})
        r.raise_for_status()
        existing.update(row["job_id"] for row in r.json())
    new_jobs = [j for j in jobs if j["job_id"] not in existing]
    if len(jobs) - len(new_jobs):
        log.info("Skipped %d job(s) already in Supabase.", len(jobs) - len(new_jobs))
    if not new_jobs:
        log.info("No new jobs found this run.")
    return new_jobs


def insert_jobs(cfg: dict, new_jobs: list[dict], group: str) -> list[dict]:
    if not new_jobs:
        return new_jobs
    rows = []
    for j in new_jobs:
        try:  # monitor's local time -> timezone-aware ISO string
            ts = datetime.strptime(j["fetched_at"], "%Y-%m-%d %H:%M:%S").astimezone().isoformat()
        except ValueError:
            ts = None
        rows.append({"job_id": j["job_id"], "title": j["title"], "company": j["company"],
                     "location": j["location"], "posted": j["linkedin_posted"], "link": j["link"],
                     "grp": group, "work_mode": detect_work_mode(j["title"], j["location"]),
                     **({"fetched_at": ts} if ts else {})})
    r = requests.post(_url(cfg), json=rows, timeout=60,
                      headers=_headers(cfg, {"Prefer": "resolution=ignore-duplicates,return=minimal"}),
                      params={"on_conflict": "job_id"})
    r.raise_for_status()
    log.info("Inserted %d new job(s) into Supabase.", len(rows))
    return new_jobs


def purge_old_jobs(cfg: dict, days: int = 7) -> None:
    """Delete jobs fetched more than `days` days ago (mirrors the old Sheets cleanup)."""
    days = cfg.get("retention_days", days)
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    r = requests.delete(_url(cfg), headers=_headers(cfg, {"Prefer": "return=representation"}),
                        params={"fetched_at": f"lt.{cutoff}", "select": "job_id"}, timeout=30)
    r.raise_for_status()
    if r.json():
        log.info("Purged %d job(s) older than %d days.", len(r.json()), days)

