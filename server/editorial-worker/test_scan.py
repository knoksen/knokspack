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
