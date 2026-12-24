import unittest
import scan
from test_prepare import block


class Scan(unittest.TestCase):
    def setUp(self):
        self.section = block("heading_2", "games.jarlhalla.com · QUEUED")
        self.story = [block("heading_3", "Title"), block("paragraph", "Body", "https://example.org/a")]

    def test_multi(self):
        rows = scan.split_news([self.section] + self.story * 2)
        self.assertEqual(scan.classify(rows), {"source_review": 1, "possible_duplicate": 1})

    def test_published_first(self):
        rows = scan.split_news([self.section] + self.story + [
            block("heading_2", "jarlhalla.com · PUBLISHED")] + self.story)
        self.assertEqual(scan.classify(rows), {"published_label": 1, "possible_duplicate": 1})

    def test_foreign_target(self):
        self.assertRaises(ValueError, scan.split_news, [block("heading_2", "other.com · QUEUED")] + self.story)

    def test_orphan(self):
        self.assertRaises(ValueError, scan.split_news, self.story)

    def test_isolation(self):
        pages = [dict(type="child_page", id=str(i)*32, child_page=dict(title=title))
                 for i, title in enumerate(["PUBLISHED — x", "Jarlhalla Live News", "Jarlhalla Live News"])]
        report = scan.inventory(pages, lambda page: [] if page.startswith("1") else [self.section]+self.story)
        self.assertEqual((report["published_pages"], len(report["issues"]), len(report["news"])), (1,1,1))

    def test_receipt(self):
        rows = scan.split_news([block("heading_2", "jarlhalla.com · PUBLISHED"),
                                block("paragraph", "WordPress #19134")] + self.story)
        self.assertEqual(scan.classify(rows), {"published_label": 1})


    def test_five_round_queue(self):
        blocks = []
        suffixes = ("", " — Second round", " — Third round", " — Fourth round", " — Fifth round")
        for i, suffix in enumerate(suffixes):
            for target, count in (("jarlhalla.com", 2), ("games.jarlhalla.com", 2 if i == 0 else 1)):
                blocks.append(block("heading_2", f"{target} · QUEUED{suffix}"))
                for j in range(count):
                    key = f"{target}/{i}/{j}"
                    blocks.extend([block("heading_3", key),
                                   block("paragraph", "Body", f"https://example.org/{key}")])
        rows = scan.split_news(blocks)
        self.assertEqual(len(rows), 16)
        self.assertEqual(sum(r["target"] == "jarlhalla.com" for r in rows), 10)
        self.assertEqual(sum(r["target"] == "games.jarlhalla.com" for r in rows), 6)
        self.assertTrue(all(r["status"] == "QUEUED" for r in rows))

    def test_notes_are_not_story_sources(self):
        blocks = [self.section] + self.story + [
            block("paragraph", "Editorial verification: checked as part of review", "https://example.org/note"),
            block("paragraph", "Status 24.12.2026: one item queued", "https://example.org/status"),
            block("paragraph", "Read-only operations check: status observed", "https://example.org/ops")]
        page = dict(type="child_page", id="a"*32, child_page=dict(title="Jarlhalla Live News"))
        report = scan.inventory([page], lambda _: blocks)
        self.assertEqual(report["issues"], [])
        row, = report["news"]
        self.assertEqual(row["paragraphs"], ["Body"])
        self.assertEqual(row["sources"], ["https://example.org/a"])
        self.assertEqual(row["review"], "source_review")
        self.assertEqual(row["review_notes"], ["Editorial verification: checked as part of review"])
        self.assertEqual(len(report["page_notes"]), 2)
        self.assertTrue(all(n["page"] == "a"*32 for n in report["page_notes"]))

    def test_invalid_round_and_target(self):
        for heading in ("games.jarlhalla.com · QUEUED — unknown",
                        "other.com · QUEUED — Second round",
                        "games.jarlhalla.com · APPROVED — Second round",
                        "games.jarlhalla.com.evil.example · QUEUED — Second round"):
            with self.subTest(heading=heading):
                self.assertRaises(ValueError, scan.split_news, [block("heading_2", heading)] + self.story)

    def test_metadata_boundary_rejects_orphan(self):
        self.assertRaises(ValueError, scan.split_news,
                          [self.section] + self.story + [
                              block("paragraph", "Status 24.12.2026: summary"),
                              block("paragraph", "Unexpected unassigned text")])
        self.assertRaises(ValueError, scan.split_news, [self.section,
                          block("paragraph", "Editorial verification: orphan")] + self.story)

    def test_published_round_is_not_approval(self):
        rows = scan.split_news([block("heading_2", "research.jarlhalla.com · PUBLISHED — Third round")] + self.story)
        self.assertEqual(rows[0]["target"], "research.jarlhalla.com")
        self.assertEqual(scan.classify(rows), {"published_label": 1})

    def test_post_note_body_is_ambiguous(self):
        self.assertRaises(ValueError, scan.split_news, [self.section] + self.story + [
            block("paragraph", "Editorial verification: checked"),
            block("paragraph", "Unexpected body after verification")])
