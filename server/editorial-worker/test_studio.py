import base64
from datetime import datetime, timezone, timedelta
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import health
import studio


class Tools(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.file = self.root / "x.preview"
        self.file.write_text(json.dumps(dict(title="Window", slug="window", excerpt="Repair",
            sources=["https://a.org", "https://b.org"],
            content="https://a.org https://b.org https://jarlhalla.com/")))
        self.local = self.enterContext(patch.object(studio, "local"))
        self.reply = dict(done=True, response='{"prompt":"Timber joinery in winter light"}')
        self.now = datetime.now(timezone.utc)

    def test_reuse(self):
        self.local.return_value = self.reply
        for i in range(2):
            studio.candidate(self.file, self.root)
        self.local.assert_called_once()
        self.assertNotIn("a.org", self.local.call_args.args[2]["prompt"])

    def test_incomplete(self):
        self.local.return_value = dict(done=False)
        self.assertRaises(ValueError, studio.candidate, self.file, self.root)

    def test_jpeg(self):
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (1024, 576)).save(buf, "PNG")
        self.local.side_effect = [self.reply, {"images": [base64.b64encode(buf.getvalue()).decode()]}]
        studio.candidate(self.file, self.root)
        key = studio.candidate(self.file, self.root, True)
        with Image.open(self.root / (key + ".jpg")) as im:
            self.assertEqual((im.format, im.size), ("JPEG", (1024, 576)))

    def test_missing_brief(self):
        self.assertRaises(ValueError, studio.candidate, self.file, self.root, True)
        self.local.assert_not_called()

    def test_invalid_image(self):
        self.local.return_value = {"images":["!!!"]}
        self.assertRaises(ValueError, studio.render, "sample")

    def test_stale(self):
        self.file.write_text(json.dumps({"time": (self.now-timedelta(hours=7)).isoformat()}))
        self.assertEqual(health.inspect(self.file, False, self.now)["state"], "stale")

    def test_missing(self):
        self.assertFalse(health.summary(self.root / "missing", self.file)["jobs_ok"])

    def test_redaction(self):
        self.file.write_text(json.dumps(dict(time=self.now.isoformat(), mode="check",
            ok=True, items=2, private="private")))
        status = health.inspect(self.file, False, self.now)
        self.assertEqual(status["state"], "ok")
        self.assertNotIn("private", status)

    def test_failed(self):
        self.file.write_text(json.dumps(dict(time=self.now.isoformat(), state="failed")))
        self.assertEqual(health.inspect(self.file, True, self.now)["state"], "failed")
