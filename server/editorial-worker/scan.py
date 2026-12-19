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


def split_news(blocks):
    current = section = None
    rows = []
    for b in blocks:
        kind = b["type"]
        wp.require(not b.get("has_children"), "nested blocks")
        spans = b[kind].get("rich_text", [])
        text = "".join(s["plain_text"] for s in spans).strip()
        if kind == "heading_2":
            current = None
            section = re.fullmatch(r"((?:games\.|research\.)?jarlhalla\.com)\s*·\s*(QUEUED|PUBLISHED)", text)
            wp.require(section, "unknown destination or status")
        elif kind == "heading_3":
            wp.require(section and text, "missing section")
            current = dict(target=section[1], status=section[2], title=text, paragraphs=[], sources=[])
            rows.append(current)
        elif kind == "paragraph" and text:
            if current is None and section and section[2] == "PUBLISHED" and re.match(r"WordPress #\d+", text):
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
    for r in sorted(rows, key=lambda r: r["status"] != "PUBLISHED"):
        keys = {("title", " ".join(r["title"].casefold().split()))}
        keys.update(("url", link.split("#")[0].rstrip("/")) for link in r["sources"])
        if r["status"] == "PUBLISHED":
            result = "published_label"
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
    report = dict(news=[], articles=[], issues=[], skipped=[], published_pages=0)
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
                items = split_news(read(page))
                report["news"].extend(dict(row, page=page) for row in items)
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
