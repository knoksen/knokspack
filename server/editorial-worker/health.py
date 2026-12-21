"""Read-only status adapter. No listening socket or credentials."""
from datetime import datetime, timezone
import json
from pathlib import Path
import sys


def inspect(path, scan, now):
    try:
        data = json.loads(path.read_text())
        age = (now - datetime.fromisoformat(data["time"])).total_seconds()
        if not 0 <= age <= 21600:
            return {"state": "stale"}
        if scan:
            state = data["state"]
            if state not in ("ok", "partial", "failed", "empty"):
                raise ValueError
            if state == "failed":
                return {"state": state, "age_seconds": int(age)}
            keys = ("news", "articles", "issues", "skipped", "published_pages")
        else:
            if data["mode"] not in ("check", "draft", "live"):
                raise ValueError
            state = "ok" if data["ok"] is True and data["items"] > 0 else "failed"
            keys = ("items",)
        result = {"state": state, "age_seconds": int(age)}
        if not scan:
            result["mode"] = data["mode"]
        for k in keys:
            if type(data[k]) is not int or data[k] < 0:
                raise ValueError
            result[k] = data[k]
        return result
    except (OSError, ValueError, KeyError, TypeError, OverflowError):
        return {"state": "unknown"}


def summary(review, worker):
    now = datetime.now(timezone.utc)
    a = inspect(review, True, now)
    b = inspect(worker, False, now)
    return dict(service="jh-publisher", version="0.4", scan=a, worker=b,
                jobs_ok=a["state"] == b["state"] == "ok")


if __name__ == "__main__":
    result = summary(Path("/var/lib/jh-review/scan-status.json"),
                     Path("/var/lib/jh-publisher/status.json"))
    print(json.dumps(result))
    sys.exit(0 if result["jobs_ok"] else 1)
