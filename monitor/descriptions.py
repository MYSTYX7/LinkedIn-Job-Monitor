"""Job description fetching + work-mode (Remote / Hybrid / On-site) detection.

Descriptions come from LinkedIn's public guest endpoint
  https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/<job_id>
(the <div class="description__text description__text--rich"> block). They are
sanitised to a small whitelist of tags before being stored, because the
dashboard renders them as HTML.
"""

import re
import random
import logging

import requests
from bs4 import BeautifulSoup

from monitor import throttle
from monitor.throttle import LinkedInRateLimited
from monitor.linkedin import USER_AGENTS, _rl

log = logging.getLogger("job_monitor")

POSTING_URL = "https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{}"
ALLOWED = {"p", "br", "ul", "ol", "li", "strong", "b", "em", "i", "u", "h1", "h2", "h3", "h4"}
DROP = {"script", "style", "button", "svg", "iframe", "form", "input", "img", "a"}  # 'a' dropped entirely (text kept below)
MAX_LEN = 40000


# ----------------------------------------------------------------- work mode
_TL_HYBRID = re.compile(r"\bhybrid\b", re.I)
_TL_REMOTE = re.compile(r"\bremote(ly)?\b|\bwork from home\b|\bwfh\b", re.I)
_TL_ONSITE = re.compile(r"\bon-?\s?site\b|\bin-?office\b", re.I)
_D_HYBRID = re.compile(
    r"hybrid\s+(work|working|role|position|model|schedule|setup|set-up|basis|mode|arrangement|environment of)"
    r"|\bhybrid\b.{0,40}\b(office|days|on-?site)\b|\b(office|on-?site)\b.{0,40}\bhybrid\b"
    r"|\b\d\s+days?\s+(a|per)\s+week\s+(in|at|from)\s+(the\s+)?office", re.I | re.S)
_D_REMOTE = re.compile(
    r"fully\s+remote|100%\s*remote|remote[-\s](first|friendly|role|position|job|opportunity|work\b)"
    r"|work(ing)?\s+(remotely|from\s+home|from\s+anywhere)|\bwfh\b|this\s+is\s+a\s+remote", re.I)
_D_ONSITE = re.compile(r"\bon-?\s?site\b|\bin-?office\b|office[-\s]based|work\s+from\s+(the\s+)?office", re.I)


def detect_work_mode(title: str, location: str, description_text: str = "") -> str:
    """Best-effort guess: LinkedIn's guest pages don't expose a structured work-type field.
    Title/location are the strongest signals; the description is used next.
    Falls back to On-site when nothing indicates otherwise."""
    head = f"{title} {location}"
    if _TL_HYBRID.search(head):
        return "Hybrid"
    if _TL_REMOTE.search(head):
        return "Remote"
    if _TL_ONSITE.search(head):
        return "On-site"
    if description_text:
        if _D_HYBRID.search(description_text):
            return "Hybrid"
        if _D_REMOTE.search(description_text):
            return "Remote"
    return "On-site"


# --------------------------------------------------------------- description
def sanitize_description(node) -> str:
    for tag in node.find_all(True):
        if getattr(tag, "decomposed", False):
            continue
        name = tag.name
        if name == "a":
            tag.unwrap()                     # keep the text, drop the link
        elif name in DROP:
            tag.decompose()
        elif name not in ALLOWED:
            tag.unwrap()
        else:
            tag.attrs = {}
    html = node.decode_contents().strip()
    html = re.sub(r"(\s*<br/?>\s*){3,}", "<br/><br/>", html)
    return html[:MAX_LEN]


def parse_description(html: str):
    """Return sanitised description HTML, or '' if the page has no description block."""
    soup = BeautifulSoup(html, "html.parser")
    node = soup.select_one("div.description__text") or soup.select_one("div.show-more-less-html__markup")
    return sanitize_description(node) if node else ""


def fetch_description(cfg: dict, job_id: str):
    """Return sanitised HTML ('' if posting gone / no block). Raises LinkedInRateLimited on 429/5xx."""
    rl = _rl(cfg)
    throttle.check_cooldown()
    throttle.wait_for_slot(rl["min_delay"], rl["max_delay"])
    headers = {
        "User-Agent": random.choice(USER_AGENTS),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://www.linkedin.com/jobs/",
    }
    resp = requests.get(POSTING_URL.format(job_id), headers=headers, timeout=20)
    if resp.status_code == 429 or resp.status_code >= 500:
        throttle.start_cooldown(rl["cooldown_minutes"])
        raise LinkedInRateLimited(f"HTTP {resp.status_code} on job {job_id}")
    if resp.status_code in (400, 404, 410):
        return ""
    resp.raise_for_status()
    throttle.clear_cooldown()
    return parse_description(resp.text)


def text_of(html: str) -> str:
    return BeautifulSoup(html or "", "html.parser").get_text(" ", strip=True)


def enrich(cfg: dict, jobs: list[dict]) -> list[dict]:
    """Set job['work_mode'] on every job and job['description'] where we could fetch it.
    Fetches at most cfg['max_descriptions_per_run'] (default 40) to keep runs short; the
    rest are picked up later by supabase_store.backfill_descriptions()."""
    limit = cfg.get("max_descriptions_per_run", 40)
    blocked = False
    for n, j in enumerate(jobs):
        j["description"] = None
        j["work_mode"] = detect_work_mode(j["title"], j["location"])
        if blocked or n >= limit:
            continue
        try:
            html = fetch_description(cfg, j["job_id"])
        except LinkedInRateLimited as exc:
            log.warning("Description fetch rate limited — stopping description fetches this run: %s", exc)
            blocked = True
            continue
        except requests.RequestException as exc:
            log.warning("Description fetch failed for %s: %s", j["job_id"], exc)
            continue
        j["description"] = html
        j["work_mode"] = detect_work_mode(j["title"], j["location"], text_of(html))
    got = sum(1 for j in jobs if j["description"] is not None)
    log.info("Fetched descriptions for %d/%d new job(s).", got, len(jobs))
    return jobs
