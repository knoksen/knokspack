# JarlhallaAI — local model connection check

The standard authenticated admin AI page selects Ollama first, independently of the server's existing default provider. OpenAI and Claude remain available by explicit selection when reported as configured. No automatic provider fallback is introduced. A missing or invalid configuration response blocks sending prompts until configuration is verified; it is not a live provider status. The native workspace's older API is preserved and the new check is disabled there rather than guessing an endpoint.

## What the observation means

The manual **Check local model** button uses the existing same-origin, authenticated proxy and `POST /ollama/check`; the request contains no prompt, model ID, URL or credential. The loopback-bound backend checks only its server-configured Ollama `/v1/models` catalogue. It accepts literal IPv4 or IPv6 loopback addresses with the documented `/v1` path, including a port forwarded through an approved SSH tunnel. Non-loopback endpoints (including DNS names), credentials embedded in URLs, query strings and alternate paths are not supported by this check. It refuses redirects and environment proxies, allows one simultaneous probe, limits total time to five seconds and response body to 64 KiB, and does not decompress remote content.

The versioned response includes an observation timestamp, elapsed check time and a bounded status: model advertised, missing, unsupported configuration, rejected, invalid/oversized response, timeout or network error. No model list, URLs, credentials or upstream error messages are returned. A listed model is evidence that the catalogue responded and advertised the configured model ID at that moment — not evidence of text generation, privacy, physical location, model performance or release readiness. No AI generation, model installation, setting changes or cloud fallback occur from the probe.

## Validation

Run from a checked-out source tree:

```sh
npm run test:ai-connector
python -m unittest discover -s server/jarlhalla-ai/tests -p test_ollama_probe.py -v
python -m py_compile server/jarlhalla-ai/app.py server/jarlhalla-ai/ollama_probe.py
bash -n deploy/jarlhalla/bootstrap-admin-ai.sh
```

The isolated backend tests use a mocked HTTP transport; no host or model is contacted. Full route regressions additionally require the server requirements and pytest, and UI regressions require the frontend dependencies:

```sh
python -m pytest server/jarlhalla-ai/tests -q
npm test -- --runInBand components/__tests__/JarlhallaAIPage.test.tsx services/__tests__/jarlhallaAiService.test.ts
npm run build
```

## Release boundary

The source-defined service binds to loopback; the existing admin Nginx config protects the entire AI API prefix with authentication. Review the actual deployed authentication, binding and proxy mapping before any staging or production exposure. In particular, do not expose this route publicly, and verify anonymous requests are denied on the authorized staging host. Keep the existing native workspace and separate WordPress AI REST routes unchanged. Deploy reviewed backend files (`app.py`, `ollama_probe.py`, requirements) and the reviewed frontend build together only after explicit revision/environment approval, backup and rollback preparation. The bootstrap copy list is updated for future reviewed installs; do not run the broad bootstrap merely to apply this feature. Rollback is the paired prior backend and frontend revision; no database migration or settings change is required. A real model-list and inference test remains separately authorized operator work.
