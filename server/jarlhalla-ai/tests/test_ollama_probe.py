"""No provider SDK, credentials, or external services required."""
import asyncio
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import httpx

sys.path.insert(0, str(Path(__file__).parents[1]))
import ollama_probe as probe


class UrlTests(unittest.TestCase):
    def test_documented_loopback_urls(self):
        self.assertEqual(probe.local_models_url("http://127.0.0.1:11436/v1"), "http://127.0.0.1:11436/v1/models")
        self.assertEqual(probe.local_models_url("https://[::1]:1234/v1/"), "https://[::1]:1234/v1/models")

    def test_unapproved_urls(self):
        for url in (
            "http://localhost:11434/v1", "http://example.invalid/v1", "http://192.168.1.2/v1",
            "http://169.254.169.254/v1", "file:///v1", "http://127.0.0.1:0/v1",
            "http://127.0.0.1:99999/v1", "http://user:secret@127.0.0.1/v1",
            "http://127.0.0.1/v1?next=http://example.invalid", "http://127.0.0.1/v1#fragment",
            "http://127.0.0.1/admin", "http://127.0.0.1.example.invalid/v1", "http://[::ffff:127.0.0.1]/v1",
        ):
            with self.subTest(url=url):
                self.assertIsNone(probe.local_models_url(url))


def response(data=b"", status=200, headers=None):
    return httpx.Response(status, stream=httpx.ByteStream(data), headers=headers)


class ProbeTests(unittest.IsolatedAsyncioTestCase):
    async def verify(self, handler, **kwargs):
        return await probe.check_ollama(
            kwargs.get("base", "http://127.0.0.1:11434/v1"),
            kwargs.get("model", "test-model:tag"),
            kwargs.get("key", "fixture-credential"),
            transport=httpx.MockTransport(handler),
        )

    async def test_success_only_reports_allowlisted_evidence(self):
        seen = []
        def handler(request):
            seen.append(request)
            return response(json.dumps({"data": [{"id": "test-model:tag"}, {"id": "fixture-private-id", "extra": "secret"}]}).encode())
        report = await self.verify(handler)
        self.assertEqual(report["status"], "model_available")
        self.assertEqual(report["scope"], "model-list")
        self.assertFalse(report["generationTested"])
        self.assertRegex(report["checkedAt"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        self.assertIsInstance(report["elapsedMs"], int)
        self.assertEqual(set(report), {"schemaVersion", "provider", "scope", "status", "checkedAt", "elapsedMs", "generationTested"})
        self.assertEqual(len(seen), 1)
        self.assertEqual(seen[0].method, "GET")
        self.assertEqual(str(seen[0].url), "http://127.0.0.1:11434/v1/models")
        self.assertEqual(seen[0].headers["Authorization"], "Bearer fixture-credential")
        self.assertEqual(seen[0].content, b"")
        self.assertNotIn("fixture-", json.dumps(report))
        self.assertNotIn("test-model", json.dumps(report))

    async def test_missing_model_exact_not_prefix(self):
        report = await self.verify(lambda _: response(b'{"data":[{"id":"test-model"}]}'))
        self.assertEqual(report["status"], "model_missing")
        self.assertEqual((await self.verify(lambda _: response(b'{"data":[]}')))["status"], "model_missing")

    async def test_no_request_for_non_loopback_or_invalid_model(self):
        def never(_): self.fail("network must not be attempted")
        for kw in ({"base": "https://external.invalid/v1"}, {"model": ""}, {"model": "x" * 201}):
            self.assertEqual((await self.verify(never, **kw))["status"], "unsupported_configuration")

    async def test_no_redirect_and_no_credentials_to_second_host(self):
        urls = []
        def handler(request):
            urls.append(str(request.url))
            return response(status=302, headers={"Location": "https://external.invalid/private"})
        report = await self.verify(handler)
        self.assertEqual(report["status"], "upstream_rejected")
        self.assertEqual(urls, ["http://127.0.0.1:11434/v1/models"])
        self.assertNotIn("external", json.dumps(report))

    async def test_error_response_not_echoed(self):
        for status in (401, 403, 404, 500):
            report = await self.verify(lambda _: response(b"fixture-secret", status))
            self.assertEqual(report["status"], "upstream_rejected")
            self.assertNotIn("fixture-secret", json.dumps(report))

    async def test_invalid_shapes_and_compressed_content(self):
        for payload in (b'not-json', b'{}', b'[]', b'{"data":null}', b'{"data":[{"id":9}]}', b'{"data":[null]}', b'{"data":[{"id":""}]}'):
            self.assertEqual((await self.verify(lambda _: response(payload)))["status"], "invalid_response")
        report = await self.verify(lambda _: response(b'compressed', headers={"Content-Encoding": "gzip"}))
        self.assertEqual(report["status"], "invalid_response")

    async def test_oversize_is_bounded(self):
        report = await self.verify(lambda _: response(b"x" * (probe.MAX_RESPONSE_BYTES + 1)))
        self.assertEqual(report["status"], "response_too_large")

    async def test_timeout_and_network_failures_are_distinct_and_sanitized(self):
        def timeout(_): raise httpx.ReadTimeout("fixture-private")
        def fail(_): raise httpx.ConnectError("fixture-private")
        for handler, expected in ((timeout, "timeout"), (fail, "network_error")):
            report = await self.verify(handler)
            self.assertEqual(report["status"], expected)
            self.assertNotIn("fixture-private", json.dumps(report))

    async def test_total_deadline(self):
        async def delayed(_):
            await asyncio.sleep(0.1)
            return response(b'{"data":[]}')
        with patch.object(probe, "DEADLINE_SECONDS", 0.01):
            self.assertEqual((await self.verify(delayed))["status"], "timeout")


if __name__ == "__main__":
    unittest.main()
