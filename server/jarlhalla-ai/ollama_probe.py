"""Read-only, loopback-only model catalogue check. No inference or fallback."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import time
from urllib.parse import urlsplit

import httpx

MAX_RESPONSE_BYTES = 64 * 1024
DEADLINE_SECONDS = 5


def local_models_url(base_url: str) -> str | None:
    """Accept only the documented direct or SSH-forwarded loopback /v1 endpoint."""
    try:
        parsed = urlsplit(base_url)
        port = parsed.port
        if (
            parsed.scheme not in {"http", "https"}
            or parsed.hostname not in {"127.0.0.1", "::1"}
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
            or parsed.path not in {"/v1", "/v1/"}
            or (port is not None and not 1 <= port <= 65535)
        ):
            return None
        # Reconstruct instead of reusing untrusted URL syntax.
        host = "[::1]" if parsed.hostname == "::1" else "127.0.0.1"
        return f"{parsed.scheme}://{host}{f':{port}' if port is not None else ''}/v1/models"
    except (ValueError, TypeError):
        return None


async def check_ollama(
    base_url: str, model: str, api_key: str = "", *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, object]:
    """Return only an allowlisted observation. Never expose actual models, URLs or errors."""
    start = time.monotonic()

    def report(status: str) -> dict[str, object]:
        return {
            "schemaVersion": 1,
            "provider": "ollama",
            "scope": "model-list",
            "status": status,
            "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "elapsedMs": round((time.monotonic() - start) * 1000),
            "generationTested": False,
        }

    endpoint = local_models_url(base_url)
    if endpoint is None or not isinstance(model, str) or not model.strip() or len(model) > 200:
        return report("unsupported_configuration")

    # Server-side credential only; no client input or cross-origin redirects.
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    try:
        async with asyncio.timeout(DEADLINE_SECONDS):
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(4.0), follow_redirects=False,
                trust_env=False, transport=transport,
            ) as client:
                async with client.stream("GET", endpoint, headers=headers) as response:
                    if response.status_code != 200:
                        return report("upstream_rejected")
                    # Do not decompress unbounded upstream content.
                    if response.headers.get("content-encoding", "identity").lower() != "identity":
                        return report("invalid_response")
                    body = bytearray()
                    async for chunk in response.aiter_raw(chunk_size=8192):
                        if len(body) + len(chunk) > MAX_RESPONSE_BYTES:
                            return report("response_too_large")
                        body.extend(chunk)
                    try:
                        data = json.loads(body)
                    except (ValueError, UnicodeError, RecursionError):
                        return report("invalid_response")
                    rows = data.get("data") if isinstance(data, dict) else None
                    if not isinstance(rows, list) or any(
                        not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"]
                        for row in rows
                    ):
                        return report("invalid_response")
                    return report("model_available" if any(row["id"] == model for row in rows) else "model_missing")
    except (TimeoutError, httpx.TimeoutException):
        return report("timeout")
    except httpx.RequestError:
        return report("network_error")
    except (ValueError, UnicodeError):
        return report("invalid_response")
