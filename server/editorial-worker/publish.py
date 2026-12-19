"""Jarlhalla editorial worker. Linux, Python 3.11+, standard library."""
import base64
import datetime
import fcntl
import hashlib
import html
import json
import os
from pathlib import Path
import re
import sys
import urllib.parse as url
import urllib.request as http
import uuid

SITE = "https://jarlhalla.com"
CALENDAR = "3f7fe29092ad814c9332ec467207e6b4"
ENV = os.environ


class Direct(http.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("redirect")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def request(path, data=None, method=None):
    headers = {}
    if path.startswith("posts") or path.startswith("users/") or path.startswith("media/"):
        target = SITE + "/wp-json/wp/v2/" + path
        pair = ENV["WP_USER"] + ":" + ENV["WP_APP_PASSWORD"]
        headers["Authorization"] = "Basic " + base64.b64encode(pair.encode()).decode()
    elif path == "calendar" or path.startswith("calendar?start_cursor="):
        target = f"https://api.notion.com/v1/blocks/{CALENDAR}/children" + path[len("calendar"):]
        headers.update({"Authorization": "Bearer " + ENV["NOTION_TOKEN"],
                        "Notion-Version": "2022-06-28"})
    else:
        require(path.startswith(SITE + "/"), "origin")
        target = path
    body = None
    if data is not None:
        body = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    req = http.Request(target, body, headers, method=method)
    with http.build_opener(Direct).open(req, timeout=25) as resp:
        raw = resp.read(5000001)
        require(len(raw) <= 5000000, "response size")
        return raw.decode() if path == target else json.loads(raw)


def pages(path):
    cursor = None
    for i in range(1, 101):
        if path == "calendar":
            # Calendar pagination uses an explicit cursor, never a supplied URL.
            result = request("calendar" + ("?start_cursor=" + url.quote(cursor) if cursor else ""))
            yield from result["results"]
            if not result["has_more"]:
                return
            cursor = result["next_cursor"]
        else:
            rows = request(path + "&per_page=100&page=" + str(i))
            yield from rows
            if len(rows) < 100:
                return
    raise ValueError("pagination limit")


def validate(a):
    require(set(a) == {"title", "slug", "excerpt", "content", "featured_media", "sources"}, "fields")
    require(re.fullmatch("[a-z0-9]+(-[a-z0-9]+)*", a["slug"]) and len(a["slug"]) <= 160, "slug")
    require(0 < len(a["excerpt"].strip()) <= 180 and a["title"].strip(), "metadata")
    require(type(a["featured_media"]) is int and a["featured_media"] > 0, "media")
    require(len(set(a["sources"])) >= 2 and all(
        s.startswith("https://") and url.urlsplit(s).hostname and s in a["content"]
        for s in a["sources"]), "sources")
    require(SITE + "/" in a["content"], "internal link")
    return {k: v for k, v in a.items() if k != "sources"}


def duplicates(post, own=None):
    for key, value in [("slug", post["slug"]), ("search", post["title"])]:
        query = url.urlencode({"context": "edit", "status": "publish,draft,pending,future,private",
                               key: value, "_fields": "id,slug,title"})
        for row in pages("posts?" + query):
            if row["id"] == own:
                continue
            require(row["slug"] != post["slug"] and
                    row["title"]["raw"].strip().casefold() != post["title"].strip().casefold(),
                    "duplicate")


def save(file, value):
    tmp = file.with_suffix(".tmp")
    tmp.write_text(json.dumps(value))
    tmp.replace(file)


def verify(post, expected, status, uid):
    require(post["status"] == status and post["author"] == uid, "owner/status")
    for key, value in expected.items():
        got = post[key]
        require((got["raw"] if isinstance(got, dict) else got) == value, "content changed")


def run(article, state, mode, approval=None):
    expected = validate(article)
    uid = request("users/me")["id"]
    require(str(uid) == ENV["WP_AUTHOR_ID"], "service account")
    media = request("media/" + str(expected["featured_media"]))
    require(media["media_type"] == "image" and media["alt_text"].strip(), "image/alt")
    digest = hashlib.sha256(json.dumps([article, uid, media["source_url"], media["alt_text"]],
                                      sort_keys=True).encode()).hexdigest()
    entry = json.loads(state.read_text()) if state.exists() else {}
    require(not entry or entry["digest"] == digest, "revision mismatch")
    if entry.get("logged"):
        return "already logged"
    if mode == "check":
        duplicates(expected, entry.get("id"))
        request("calendar")
        return digest
    require(mode in ("draft", "live") and approval and approval["digest"] == digest
            and approval["mode"] == mode and re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", approval["actor"])
            and re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", approval["reference"]), "approval")
    if not entry:
        require(mode == "draft", "draft first")
        duplicates(expected)
        entry = dict(digest=digest, draft=approval, trace=uuid.uuid4().hex)
        save(state, entry)
        created = request("posts", dict(expected, status="draft"))
        entry["id"] = int(created["id"])
        save(state, entry)
    require("id" in entry, "uncertain creation; reconcile manually")
    pid = entry["id"]
    endpoint = f"posts/{pid}"
    post = request(endpoint + "?context=edit")
    require(post["id"] == pid, "post id")
    if mode == "draft":
        verify(post, expected, "draft", uid)
        return f"draft {pid}"
    require(approval["id"] == pid and ENV.get("ALLOW_PUBLICATION") == "yes", "live gate")
    if "live" not in entry:
        verify(post, expected, "draft", uid)
        duplicates(expected, pid)
        entry["live"] = approval
        save(state, entry)
        request(endpoint, {"status": "publish"})
    require(entry["live"] == approval, "approval changed")
    post = request(endpoint + "?context=edit")
    verify(post, expected, "publish", uid)
    link = post["link"]
    require(link.startswith(SITE + "/") and expected["slug"] in url.urlsplit(link).path.split("/"), "url")
    page = request(link)
    require(re.search(r'\b(?:postid-|post-)' + str(pid) + r'\b', page)
            and expected["title"] in html.unescape(page), "public verification")
    marker = "JH-" + entry["trace"]
    for block in pages("calendar"):
        if any(marker in t["plain_text"] for t in block.get("paragraph", {}).get("rich_text", [])):
            break
    else:
        stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()
        note = f"PUBLISHED | WP #{pid} | {link} | {stamp} | {approval['actor']} | {approval['reference']} | {marker}"
        request("calendar", {"children": [{"object": "block", "type": "paragraph",
                "paragraph": {"rich_text": [{"type": "text", "text": {"content": note, "link": {"url": link}}}]}}]}, "PATCH")
    save(state, dict(entry, logged=True))
    return f"verified {pid}"


def main():
    os.umask(0o077)
    root = Path(ENV.get("JH_ROOT", "/var/lib/jh-publisher"))
    mode = ENV.get("JH_MODE", "check")
    require(mode in ("check", "draft", "live"), "mode")
    failed = False
    require(all((root / d).is_dir() for d in ("queue", "state", "approvals")), "directories")
    count = 0
    with (root / "worker.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for source in sorted((root / "queue").glob("*.json")):
            count += 1
            try:
                article = json.loads(source.read_text())
                validate(article)
                require(article["slug"] == source.stem, "filename")
                permit = root / "approvals" / source.name
                approval = json.loads(permit.read_text()) if mode != "check" else None
                print(source.stem, run(article, root / "state" / source.name, mode, approval))
            except Exception as exc:
                failed = True
                print(source.stem, type(exc).__name__, getattr(exc, "code", ""),
                      str(exc) if type(exc) is ValueError and len(str(exc)) < 50 else "review")
        save(root / "status.json", dict(time=datetime.datetime.now(datetime.timezone.utc).isoformat(), mode=mode, items=count, ok=bool(count) and not failed))
    if not count:
        print("Empty queue; no integration verified")
    return int(failed or not count)


if __name__ == "__main__":
    sys.exit(main())
