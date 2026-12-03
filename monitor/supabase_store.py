"""Supabase storage backend (drop-in alternative to sheets.py). Uses plain
`requests` against the PostgREST API, so there are no new dependencies."""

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
                     "grp": group, "work_mode": j.get("work_mode"), "description": j.get("description"),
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


def backfill_descriptions(cfg: dict) -> None:
    """Fill in description + work_mode for stored jobs that don't have a description yet
    (jobs inserted before this feature, or skipped by the per-run cap). A job with no
    description block on LinkedIn is stored as '' so it is not retried forever."""
    from monitor import descriptions as D
    from monitor.throttle import LinkedInRateLimited

    limit = cfg.get("backfill_per_run", 20)
    r = requests.get(_url(cfg), headers=_headers(cfg), timeout=30,
                     params={"select": "job_id,title,location", "description": "is.null",
                             "order": "fetched_at.desc", "limit": str(limit)})
    r.raise_for_status()
    done = 0
    for row in r.json():
        try:
            html = D.fetch_description(cfg, row["job_id"])
        except LinkedInRateLimited as exc:
            log.warning("Backfill stopped (rate limited): %s", exc)
            break
        except requests.RequestException as exc:
            log.warning("Backfill failed for %s: %s", row["job_id"], exc)
            continue
        mode = D.detect_work_mode(row["title"], row["location"], D.text_of(html))
        u = requests.patch(_url(cfg), headers=_headers(cfg, {"Prefer": "return=minimal"}), timeout=30,
                           params={"job_id": f"eq.{row['job_id']}"}, json={"description": html, "work_mode": mode})
        u.raise_for_status()
        done += 1
    if done:
        log.info("Backfilled descriptions for %d existing job(s).", done)
