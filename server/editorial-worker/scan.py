"""Read-only Notion inventory. Never writes to the WordPress queue."""
from collections import Counter
from datetime import datetime, timezone
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urlsplit

import prepare
import publish as wp


# Exact destinations and statuses remain allowlisted. Round and main-topic
# suffixes are presentation metadata, not routing or approval instructions.
NEWS_SECTION = re.compile(
    r"((?:games\.|research\.)?jarlhalla\.com)\s*·\s*(QUEUED|PUBLISHED)"
    r"(?:\s*—\s*(?:(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth) round"
    r"|(?P<topic>Construction|AI and infrastructure)))?"
)
PORTAL_PENDING_SECTION = re.compile(
    r"games\.jarlhalla\.com\s*·\s*PUBLISHED ON MAIN SITE\s*·\s*PORTAL PENDING"
)
PUBLICATION_RECEIPT = re.compile(
    r"^(?P<label>PUBLISHED · Jarlhalla\.com|PUBLISHED ON MAIN SITE · PORTAL PENDING)"
    r" · \d{2}\.\d{2}\.\d{4} · "
)
PAGE_NOTE = re.compile(r"^(?:Status \d{2}\.\d{2}\.\d{4}:|Read-only operations check:)")
DAILY_HEADER = re.compile(
    r"Daily editorial queue · (?:January|February|March|April|May|June|July|August|"
    r"September|October|November|December) (?:[1-9]|[12]\d|3[01]), \d{4} \(Europe/Oslo\)"
)
DAILY_STATUS = re.compile(
    r"Status: QUEUED — authorized portal write access unavailable; no publication claimed\. "
    r"Daily volume: Main (?:[0-9]|10)/10 · Games (?P<games>[0-9]|10)/10 · Research (?:[0-9]|10)/10\."
    r"(?P<cap> Games daily cap reached\.)?"
)
GAMES_SECTION_NOTE = re.compile(
    r"(?:Games daily volume limit reached; no further Games entries today\."
    r"|No qualifying new main or research story identified\."
    r"(?: All seven requested public health/HTTPS endpoints returned HTTP \d{3} with the same probe configuration used previously\."
    r" Main homepage links to Games and Research remain present\."
    r"| All seven requested public health/HTTPS endpoints returned HTTP \d{3}; [Mm]ain homepage links to Games and Research remain present\.)?"
    r"|No additional main or research story qualified this round; all seven health/HTTPS checks returned HTTP \d{3}\."
    r"|(?:Second|Third|Fourth)-round checks: no qualifying (?:main or research update; seven|new main or research story; all seven) public health/HTTPS endpoints returned HTTP \d{3}\."
    r"|Fifth-round checks: no qualifying (?:main or research update; seven|new main or research story; all seven) public health/HTTPS endpoints returned HTTP \d{3}\."
    r" Games has reached its daily volume cap: no further Games items may be queued today\.)"
)


def split_news(blocks, page_notes=None):
    current = section = None
    note_boundary = False
    rows = []
    if page_notes is None:
        page_notes = []
    for b in blocks:
        kind = b["type"]
        wp.require(not b.get("has_children"), "nested blocks")
        spans = b[kind].get("rich_text", [])
        text = "".join(s["plain_text"] for s in spans).strip()
        if kind == "heading_2":
            current = None
            note_boundary = False
            if PORTAL_PENDING_SECTION.fullmatch(text):
                # The source explicitly distinguishes a Main publication
                # label from a pending Games presentation. This is not an
                # approval to publish on Games or move the article.
                section = ("games.jarlhalla.com", "PORTAL_PENDING")
            else:
                match = NEWS_SECTION.fullmatch(text)
                wp.require(match, "unknown destination or status")
                wp.require(not match["topic"] or match[1] == "jarlhalla.com",
                           "topic suffix outside main destination")
                section = (match[1], match[2])
        elif kind == "heading_3":
            wp.require(section and text, "missing section")
            note_boundary = False
            current = dict(target=section[0], status=section[1], title=text, paragraphs=[], sources=[])
            if current["status"] == "PORTAL_PENDING":
                current["published_on_label"] = "jarlhalla.com"
            if current["status"] in ("PUBLISHED", "PORTAL_PENDING"):
                # A linked heading can point to a publication receipt. Keep
                # only a matching HTTPS portal URL as a private unverified
                # label, not an article source or an authorization.
                receipt_host = current.get("published_on_label", current["target"])
                links = list(dict.fromkeys(s["href"] for s in spans if s.get("href")))
                if len(links) == 1:
                    url = urlsplit(links[0])
                    if (url.scheme == "https" and url.netloc == receipt_host
                            and url.path not in ("", "/")):
                        current["publication_url_label"] = links[0]
            rows.append(current)
        elif kind == "paragraph" and text:
            daily_status = DAILY_STATUS.fullmatch(text)
            if DAILY_HEADER.fullmatch(text) or daily_status:
                wp.require(not rows and section is None, "daily metadata inside section")
                wp.require(not daily_status or not daily_status["cap"] or daily_status["games"] == "10",
                           "inconsistent daily Games cap")
                page_notes.append(text)
                continue
            receipt = PUBLICATION_RECEIPT.match(text)
            if receipt:
                expected = "PUBLISHED" if receipt["label"] == "PUBLISHED · Jarlhalla.com" else "PORTAL_PENDING"
                wp.require(current and current["status"] == expected and not current["paragraphs"]
                           and not note_boundary and not current.get("publication_notes"),
                           "unassigned publication receipt")
                if expected == "PUBLISHED":
                    wp.require(current["target"] == "jarlhalla.com", "receipt target mismatch")
                current["publication_notes"] = [text]
                continue
            if text.startswith("Round status:"):
                wp.require(note_boundary and current, "unassigned round status")
                page_notes.append(text)
                current = section = None
                note_boundary = False
                continue
            if GAMES_SECTION_NOTE.fullmatch(text):
                wp.require(note_boundary and current and current["target"] == "games.jarlhalla.com",
                           "unassigned Games section note")
                page_notes.append(text)
                current = section = None
                note_boundary = False
                continue
            # These observed administrative paragraphs are private review
            # metadata. Never count their links as article source evidence.
            if PAGE_NOTE.match(text):
                page_notes.append(text)
                current = section = None
                note_boundary = False
                continue
            if text.startswith("Editorial verification:"):
                wp.require(current, "unassigned review note")
                current.setdefault("review_notes", []).append(text)
                note_boundary = True
                continue
            wp.require(not note_boundary, "content after review note")
            if current is None and section and section[1] == "PUBLISHED" and re.match(r"WordPress #\d+", text):
                continue
            wp.require(current, "unassigned paragraph")
            current["paragraphs"].append(text)
            for span in spans:
                href = span.get("href")
                if href and href.startswith("https://") and urlsplit(href).hostname:
                    if href not in current["sources"]:
                        current["sources"].append(href)
        else:
            wp.require(kind == "paragraph" or kind == "divider", "unsupported block")
    wp.require(rows, "empty news page")
    return rows


def classify(rows):
    seen = set()
    for r in sorted(rows, key=lambda r: r["status"] not in ("PUBLISHED", "PORTAL_PENDING")):
        keys = {("title", " ".join(r["title"].casefold().split()))}
        keys.update(("url", link.split("#")[0].rstrip("/")) for link in r["sources"])
        if r["status"] == "PUBLISHED":
            result = "published_label"
        elif r["status"] == "PORTAL_PENDING":
            result = "portal_pending_review"
        elif keys & seen:
            result = "possible_duplicate"
        elif not r["paragraphs"]:
            result = "missing_body"
        elif len(r["sources"]) < 2:
            result = "source_review"
        else:
            result = "editor_review"
        r["review"] = result
        seen.update(keys)
    return dict(Counter(r["review"] for r in rows))


def inventory(calendar, read):
    report = dict(news=[], articles=[], issues=[], skipped=[], page_notes=[], published_pages=0)
    for b in calendar:
        if b["type"] != "child_page":
            continue
        page = b["id"].replace("-", "").lower()
        wp.require(re.fullmatch("[a-f0-9]{32}", page), "page ID")
        title = b["child_page"]["title"].strip()
        if title.upper().startswith("PUBLISHED"):
            report["published_pages"] += 1
            continue
        try:
            if title.startswith("Jarlhalla Live News"):
                notes = []
                items = split_news(read(page), notes)
                report["news"].extend(dict(row, page=page) for row in items)
                report["page_notes"].extend(dict(page=page, text=note) for note in notes)
            elif re.match(r"^(DRAFT|Awaiting approval|Approved)\s+—", title, re.I):
                article = prepare.extract(read(page))
                report["articles"].append(dict(page=page, article=article))
            else:
                report["skipped"].append(page)
        except Exception as exc:
            report["issues"].append(dict(page=page, error=type(exc).__name__,
                                         code=getattr(exc, "code", None)))
    report["counts"] = classify(report["news"])
    return report


def atomic(path, obj):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
    os.replace(f.name, path)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("review", type=Path)
    root = parser.parse_args().review
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (root / "scan.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        status = dict(service="editorial-scan", state="failed", time=datetime.now(timezone.utc).isoformat())
        try:
            def read(page):
                time.sleep(0.45)
                return prepare.children(page)
            report = inventory(wp.pages("calendar"), read)
            atomic(root / "review.json", report)
            status.update(news=len(report["news"]), counts=report["counts"],
                          articles=len(report["articles"]), issues=len(report["issues"]),
                          skipped=len(report["skipped"]), published_pages=report["published_pages"],
                          state="partial" if report["issues"] else "ok" if report["news"] or report["articles"] else "empty")
        finally:
            atomic(root / "scan-status.json", status)
            print(json.dumps(status))
        return int(status["state"] != "ok")


if __name__ == "__main__":
    raise SystemExit(main())
