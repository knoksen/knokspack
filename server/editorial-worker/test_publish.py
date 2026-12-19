import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import publish as p
real_request = p.request


class Worker(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state = Path(tmp.name) / "state.json"
        self.a = dict(title="Sample", slug="sample", excerpt="Summary", featured_media=5,
                      content="https://jarlhalla.com/ https://example.org/a https://example.org/b",
                      sources=["https://example.org/a", "https://example.org/b"])
        self.posts = []
        self.writes = []
        self.blocks = []
        self.page = 'class="postid-7">Sample'
        self.fail = False
        self.enterContext(patch.dict(p.ENV, WP_AUTHOR_ID="3", ALLOW_PUBLICATION="yes"))
        self.enterContext(patch.object(p, "request", self.api))
        self.permit = dict(actor="editor", reference="ticket-1", mode="draft", digest=self.go("check"))

    def api(self, path, data=None, method=None):
        if data:
            self.writes.append(path)
        if path == "users/me":
            return {"id": 3}
        if path == "media/5":
            return dict(media_type="image", alt_text="photo", source_url="image")
        if path.startswith("posts?"):
            return self.posts
        if path == "posts":
            post = dict(data, id=7, author=3, link=p.SITE + "/sample/")
            for key in ("title", "content", "excerpt"):
                post[key] = {"raw": post[key]}
            self.posts.append(post)
            return post
        if path.startswith("posts/7"):
            if data:
                self.posts[0].update(data)
            return self.posts[0]
        if path == p.SITE + "/sample/":
            return self.page
        if path == "calendar":
            if data:
                note = data["children"][0]["paragraph"]["rich_text"][0]["text"]["content"]
                self.blocks.append({"paragraph": {"rich_text": [{"plain_text": note}]}})
                if self.fail:
                    raise TimeoutError
            return dict(results=self.blocks, has_more=False)
        raise AssertionError(path)

    def go(self, mode):
        return p.run(self.a, self.state, mode, getattr(self, "permit", None))

    def draft(self):
        self.assertEqual(self.go("draft"), "draft 7")
        self.permit.update(mode="live", id=7)

    def test_read_only(self):
        self.assertEqual(self.writes, [])

    def test_retry(self):
        self.draft()
        self.fail = True
        self.assertRaises(TimeoutError, self.go, "live")
        self.assertEqual(self.go("live"), "verified 7")
        self.assertEqual(self.go("live"), "already logged")
        self.assertEqual(self.writes, ["posts", "posts/7", "calendar"])

    def test_gate(self):
        self.draft()
        p.ENV.pop("ALLOW_PUBLICATION")
        self.assertRaises(ValueError, self.go, "live")
        self.assertEqual(self.writes, ["posts"])

    def test_wrong_id(self):
        self.draft()
        self.permit["id"] = 9
        self.assertRaises(ValueError, self.go, "live")

    def test_changed_draft(self):
        self.draft()
        self.posts[0]["content"]["raw"] = "edited"
        self.assertRaises(ValueError, self.go, "live")

    def test_duplicate(self):
        self.draft()
        self.state.unlink()
        self.permit["mode"] = "draft"
        self.assertRaisesRegex(ValueError, "duplicate", self.go, "draft")

    def test_no_proof(self):
        self.draft()
        self.page = "Sample"
        self.assertRaises(ValueError, self.go, "live")
        self.assertFalse(self.blocks)

    def test_revision(self):
        self.a["title"] = "Changed"
        self.assertRaises(ValueError, self.go, "draft")

    def test_uncertain(self):
        self.state.write_text(json.dumps({"digest": self.permit["digest"]}))
        self.assertRaisesRegex(ValueError, "uncertain", self.go, "draft")

    def test_source(self):
        self.a["sources"].pop()
        self.assertRaises(ValueError, self.go, "draft")

    def test_foreign(self):
        self.assertRaises(ValueError, real_request, "https://example.com/")
