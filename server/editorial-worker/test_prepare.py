import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import prepare as p


def block(kind, text, href=None):
    return {"type": kind, kind: {"rich_text": [{"plain_text": text, "href": href}]}}


class Preparation(unittest.TestCase):
    def setUp(self):
        self.blocks = [
            block("paragraph", "Status: Awaiting approval\nSlug: windows\nMeta description: Repair"),
            block("heading_1", "Windows"),
            block("paragraph", "<script>", p.wp.SITE + "/guide/"),
            block("heading_2", "Sources"),
            block("numbered_list_item", "First", "https://example.org/a"),
            block("numbered_list_item", "Second", "https://example.org/b"),
            block("heading_2", "Editorial approval summary"),
            block("paragraph", "private notes")]
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.jpeg = self.folder / "sample.jpg"
        self.jpeg.write_bytes(b"\xff\xd8\xffmock\xff\xd9")
        self.enterContext(patch.dict(p.os.environ, WP_AUTHOR_ID="3"))
        self.api = self.enterContext(patch.object(p.wp, "request"))
        self.api.return_value = dict(id=3, author=3, mime_type="image/jpeg", alt_text="Photo")
        self.upload = self.enterContext(patch.object(p, "upload", return_value=8))

    def test_boundary(self):
        a = p.extract(self.blocks)
        self.assertNotIn("private", a["content"])
        self.assertIn("&lt;script&gt;", a["content"])
        self.assertIn("</ol>", a["content"])
        self.assertNotIn("featured_media", a)

    def test_missing_boundary(self):
        self.assertRaises(ValueError, p.extract, self.blocks[:-2])

    def test_unsafe_link(self):
        self.blocks[2] = block("paragraph", "x", "javascript:x")
        self.assertRaises(ValueError, p.extract, self.blocks)

    def test_reuse(self):
        for _ in range(2):
            self.assertEqual(p.attach(self.jpeg, "Photo", self.folder), 8)
        self.upload.assert_called_once()

    def test_timeout(self):
        self.upload.side_effect = TimeoutError
        self.assertRaises(TimeoutError, p.attach, self.jpeg, "Photo", self.folder)
        self.assertRaises(ValueError, p.attach, self.jpeg, "Photo", self.folder)
        self.upload.assert_called_once()

    def test_alt(self):
        self.api.side_effect = [{"id": 3}, dict(author=3, mime_type="image/jpeg", alt_text=""),
                                {}, {"alt_text":"Photo"}]
        p.attach(self.jpeg, "Photo", self.folder)
        self.api.assert_any_call("media/8", {"alt_text":"Photo"})

    def test_format(self):
        self.jpeg.write_bytes(b"<svg>")
        self.assertRaises(ValueError, p.attach, self.jpeg, "Photo", self.folder)
        self.upload.assert_not_called()
