"""Import one calendar child into a private review directory. No publication."""
import argparse
import base64
import hashlib
import html
import json
import os
from pathlib import Path
import re
from urllib import parse, request

import publish as wp
from publish import require


def children(page):
    cursor = None
    for _ in range(50):
        endpoint = f"https://api.notion.com/v1/blocks/{page}/children"
        if cursor:
            endpoint += "?" + parse.urlencode({"start_cursor": cursor})
        req = request.Request(endpoint, headers={
            "Authorization": "Bearer " + os.environ["NOTION_TOKEN"],
            "Notion-Version": "2022-06-28"})
        with request.build_opener(wp.Direct).open(req, timeout=25) as response:
            data = json.loads(response.read(5000000))
        yield from data["results"]
        if not data["has_more"]:
            return
        cursor = data["next_cursor"]
        require(cursor, "missing cursor")
    raise ValueError("too many blocks")


def extract(blocks):
    tags = {"paragraph": "p", "heading_2": "h2", "heading_3": "h3",
            "quote": "blockquote", "bulleted_list_item": "ul", "numbered_list_item": "ol"}
    meta, body, links = [], [], []
    title = group = None
    sources = False
    for block in blocks:
        kind = block["type"]
        require(not block.get("has_children"), "nested content needs review")
        spans = block[kind].get("rich_text", [])
        text = "".join(s["plain_text"] for s in spans).strip()
        if kind == "heading_2" and text.casefold() == "editorial approval summary":
            break
        if kind == "heading_1":
            require(not title and text, "ambiguous title")
            title = text
            continue
        if not title:
            require(kind == "paragraph", "unknown metadata")
            meta.extend(text.splitlines())
            continue
        if kind == "heading_2":
            sources = text.casefold() == "sources"
        require(kind in tags and (not sources or kind != "heading_3"), "unsupported section")
        tag = tags[kind]
        parts = []
        for span in spans:
            require(span.get("type", "text") == "text", "unsupported inline content")
            value = html.escape(span["plain_text"]).replace("\n", "<br>")
            for key, element in (("bold", "strong"), ("italic", "em"), ("code", "code")):
                if span.get("annotations", {}).get(key):
                    value = f"<{element}>{value}</{element}>"
            href = span.get("href")
            if href:
                require(href.startswith("https://") and parse.urlsplit(href).hostname, "link")
                value = f'<a href="{html.escape(href)}">{value}</a>'
                if sources and not href.startswith(wp.SITE + "/"):
                    links.append(href)
            parts.append(value)
        current = tag if tag in ("ul", "ol") else None
        if current != group:
            if group:
                body.append(f"</{group}>")
            if current:
                body.append(f"<{current}>")
            group = current
        if group:
            tag = "li"
        body.append(f"<{tag}>{''.join(parts)}</{tag}>")
    else:
        raise ValueError("missing editorial boundary")
    if group:
        body.append(f"</{group}>")

    def field(name):
        values = [line.partition(":")[2].strip() for line in meta if line.startswith(name + ":")]
        require(len(values) == 1, name)
        return values[0]

    require(title and field("Status").casefold() in ("draft", "awaiting approval", "approved"), "status")
    article = dict(title=title, slug=field("Slug"), excerpt=field("Meta description"),
                   content="\n".join(body), sources=list(dict.fromkeys(links)))
    wp.validate(dict(article, featured_media=1))
    return article


def upload(raw, checksum):
    pair = os.environ["WP_USER"] + ":" + os.environ["WP_APP_PASSWORD"]
    req = request.Request(wp.SITE + "/wp-json/wp/v2/media", raw, headers={
        "Authorization": "Basic " + base64.b64encode(pair.encode()).decode(),
        "Content-Type": "image/jpeg",
        "Content-Disposition": f'attachment; filename="jh-{checksum}.jpg"'})
    with request.build_opener(wp.Direct).open(req, timeout=45) as response:
        return int(json.loads(response.read(1000000))["id"])


def attach(image, alt, folder):
    require(image.is_file() and image.stat().st_size <= 8000000 and alt.strip(), "image or alt")
    raw = image.read_bytes()
    require(raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9"), "JPEG required")
    uid = wp.request("users/me")["id"]
    require(str(uid) == os.environ["WP_AUTHOR_ID"], "wrong account")
    checksum = hashlib.sha256(raw).hexdigest()
    record = folder / (checksum + ".receipt")
    if not record.exists():
        with record.open("x") as f:
            json.dump({"alt": alt}, f)
        mid = upload(raw, checksum)
        require(mid > 0, "media ID")
        wp.save(record, {"alt": alt, "id": mid})
    receipt = json.loads(record.read_text())
    require(receipt.get("id") and receipt["alt"] == alt, "inspect media manually")
    path = "media/" + str(receipt["id"])
    media = wp.request(path)
    require(media["author"] == uid and media["mime_type"] == "image/jpeg", "media mismatch")
    if not media["alt_text"]:
        wp.request(path, {"alt_text": alt})
    require(wp.request(path)["alt_text"] == alt, "alt mismatch")
    return receipt["id"]


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("page", type=lambda s: s.replace("-", "").lower())
    parser.add_argument("review", type=Path)
    parser.add_argument("--jpeg", type=Path)
    parser.add_argument("--alt")
    parser.add_argument("--upload-reviewed", help="SHA-256 of reviewed preview")
    args = parser.parse_args()
    require(re.fullmatch("[0-9a-f]{32}", args.page), "page ID")
    require(any(b["type"] == "child_page" and b["id"].replace("-", "") == args.page
                and not b["child_page"]["title"].upper().startswith("PUBLISHED")
                for b in wp.pages("calendar")), "not an unpublished calendar child")
    article = extract(children(args.page))
    preview = args.review / (args.page + ".preview")
    data = json.dumps(article, ensure_ascii=False, indent=2).encode()
    digest = hashlib.sha256(data).hexdigest()
    if not args.upload_reviewed:
        preview.write_bytes(data)
        print(digest)
        return
    require(preview.read_bytes() == data and args.upload_reviewed == digest, "review changed")
    require(args.jpeg and args.alt, "image and alt required")
    wp.duplicates(article)
    output = args.review / (article["slug"] + ".json")
    require(not output.exists(), "review file exists")
    article["featured_media"] = attach(args.jpeg, args.alt, args.review)
    wp.validate(article)
    with output.open("x") as file:
        json.dump(article, file, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
