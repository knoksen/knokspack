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

    def test_daily_queue_with_topics_and_section_notes(self):
        blocks = [
            block("paragraph", "Daily editorial queue · December 28, 2026 (Europe/Oslo)"),
            block("paragraph", "Status: QUEUED — authorized portal write access unavailable; no publication claimed. Daily volume: Main 3/10 · Games 10/10 · Research 0/10."),
        ]
        for i, round_name in enumerate(("First", "Second", "Third", "Fourth", "Fifth")):
            blocks.append(block("heading_2", f"games.jarlhalla.com · QUEUED — {round_name} round"))
            for j in range(2):
                blocks += [block("heading_3", f"Game {i}-{j}"),
                           block("paragraph", "Story", f"https://example.org/game/{i}/{j}"),
                           block("paragraph", "Editorial verification: checked", "https://example.org/review")]
            if i == 0:
                blocks.append(block("paragraph", "No qualifying new main or research story identified. All seven requested public health/HTTPS endpoints returned HTTP 200 with the same probe configuration used previously. Main homepage links to Games and Research remain present.", "https://example.org/health"))
            if i == 4:
                blocks.append(block("paragraph", "Games daily volume limit reached; no further Games entries today."))
        for topic, count in (("Construction", 1), ("AI and infrastructure", 2)):
            blocks.append(block("heading_2", f"jarlhalla.com · QUEUED — {topic}"))
            for j in range(count):
                blocks += [block("heading_3", f"{topic} {j}"),
                           block("paragraph", "Story", f"https://example.org/{topic.replace(' ', '-')}/{j}"),
                           block("paragraph", "Editorial verification: checked")]
        page = dict(type="child_page", id="b"*32, child_page=dict(title="Jarlhalla Live News"))
        report = scan.inventory([page], lambda _: blocks)
        self.assertEqual(report["issues"], [])
        self.assertEqual(len(report["news"]), 13)
        self.assertEqual(sum(r["target"] == "games.jarlhalla.com" for r in report["news"]), 10)
        self.assertEqual(sum(r["target"] == "jarlhalla.com" for r in report["news"]), 3)
        self.assertEqual(report["counts"], {"source_review": 13})
        self.assertEqual(len(report["page_notes"]), 4)
        self.assertTrue(all(r["status"] == "QUEUED" and len(r["sources"]) == 1 for r in report["news"]))

    def test_topic_suffix_does_not_change_domain(self):
        for heading in ("games.jarlhalla.com · QUEUED — Construction",
                        "research.jarlhalla.com · QUEUED — AI and infrastructure",
                        "jarlhalla.com · QUEUED — Other",
                        "jarlhalla.com · APPROVED — Construction",
                        "evil.example · QUEUED — Construction"):
            with self.subTest(heading=heading):
                self.assertRaises(ValueError, scan.split_news, [block("heading_2", heading)] + self.story)

    def test_daily_meta_is_not_article_body(self):
        # Metadata in the wrong place must not silently strip body text.
        for meta in (
            "Daily editorial queue · December 28, 2026 (Europe/Oslo)",
            "Status: QUEUED — authorized portal write access unavailable; no publication claimed. Daily volume: Main 3/10 · Games 10/10 · Research 0/10.",
        ):
            with self.subTest(meta=meta):
                self.assertRaises(ValueError, scan.split_news, [self.section] + self.story + [block("paragraph", meta)])

    def test_games_summary_requires_editorial_boundary(self):
        summary = block("paragraph", "Games daily volume limit reached; no further Games entries today.")
        self.assertRaises(ValueError, scan.split_news, [self.section] + self.story + [summary])
        self.assertRaises(ValueError, scan.split_news, [block("heading_2", "research.jarlhalla.com · QUEUED")] + self.story + [block("paragraph", "Editorial verification: checked"), summary])

    def test_unknown_post_review_summary_still_fails(self):
        self.assertRaises(ValueError, scan.split_news, [self.section] + self.story + [
            block("paragraph", "Editorial verification: checked"),
            block("paragraph", "No qualifying new main or research story identified. Unexpected instructions follow.")])

    def test_portal_pending_is_review_not_published_or_queue(self):
        mixed = block("heading_2", "games.jarlhalla.com · PUBLISHED ON MAIN SITE · PORTAL PENDING")
        receipt = block("paragraph", "PUBLISHED ON MAIN SITE · PORTAL PENDING · 22.12.2026 · Offentlig tittel verifisert.", "https://jarlhalla.com/public-story/")
        rows = scan.split_news([mixed, block("heading_3", "Title", "https://jarlhalla.com/public-story/"), receipt,
                                block("paragraph", "Body", "https://example.org/a"), self.section] + self.story)
        self.assertEqual(rows[0]["status"], "PORTAL_PENDING")
        self.assertEqual(rows[0]["target"], "games.jarlhalla.com")
        self.assertEqual(rows[0]["published_on_label"], "jarlhalla.com")
        self.assertEqual(rows[0]["publication_url_label"], "https://jarlhalla.com/public-story/")
        self.assertEqual(rows[0]["publication_notes"], ["PUBLISHED ON MAIN SITE · PORTAL PENDING · 22.12.2026 · Offentlig tittel verifisert."])
        self.assertEqual(rows[0]["sources"], ["https://example.org/a"])
        self.assertEqual(scan.classify(rows), {"portal_pending_review": 1, "possible_duplicate": 1})

    def test_published_receipt_is_not_source_or_body(self):
        published = block("heading_2", "jarlhalla.com · PUBLISHED")
        receipt = block("paragraph", "PUBLISHED · Jarlhalla.com · 22.12.2026 · Offentlig tittel verifisert.", "https://jarlhalla.com/")
        row, = scan.split_news([published, block("heading_3", "Title", "https://jarlhalla.com/example/"), receipt,
                                block("paragraph", "Body", "https://example.org/a")])
        self.assertEqual(row["paragraphs"], ["Body"])
        self.assertEqual(row["sources"], ["https://example.org/a"])
        self.assertEqual(row["publication_url_label"], "https://jarlhalla.com/example/")
        self.assertEqual(scan.classify([row]), {"published_label": 1})

    def test_mixed_status_invalid_destinations_and_receipt_mismatch(self):
        for heading in ("research.jarlhalla.com · PUBLISHED ON MAIN SITE · PORTAL PENDING",
                        "jarlhalla.com · PUBLISHED ON MAIN SITE · PORTAL PENDING",
                        "games.jarlhalla.com · PUBLISHED ON MAIN SITE · PORTAL PENDING — First round"):
            self.assertRaises(ValueError, scan.split_news, [block("heading_2", heading)] + self.story)
        self.assertRaises(ValueError, scan.split_news, [self.section, block("heading_3", "Title"),
                          block("paragraph", "PUBLISHED · Jarlhalla.com · 22.12.2026 · Offentlig tittel verifisert.")])
        self.assertRaises(ValueError, scan.split_news, [block("heading_2", "jarlhalla.com · PUBLISHED")] + self.story +
                          [block("paragraph", "PUBLISHED · Jarlhalla.com · 22.12.2026 · Late receipt")])

    def test_round_status_is_private_and_requires_review_boundary(self):
        metadata = block("paragraph", "Round status: One Games item queued; daily totals updated.", "https://example.org/admin")
        rows = scan.split_news([self.section] + self.story + [
            block("paragraph", "Editorial verification: checked"), metadata])
        self.assertEqual(rows[0]["sources"], ["https://example.org/a"])
        self.assertEqual(rows[0]["paragraphs"], ["Body"])
        self.assertRaises(ValueError, scan.split_news, [self.section] + self.story + [metadata])

    def test_daily_cap_and_round_checks(self):
        notes = []
        prefix = [
            block("paragraph", "Daily editorial queue · December 27, 2026 (Europe/Oslo)"),
            block("paragraph", "Status: QUEUED — authorized portal write access unavailable; no publication claimed. Daily volume: Main 0/10 · Games 10/10 · Research 0/10. Games daily cap reached."),
        ]
        summaries = [
            "No qualifying new main or research story identified. All seven requested public health/HTTPS endpoints returned HTTP 200; Main homepage links to Games and Research remain present.",
            "Second-round checks: no qualifying new main or research story; all seven public health/HTTPS endpoints returned HTTP 200.",
            "No additional main or research story qualified this round; all seven health/HTTPS checks returned HTTP 200.",
            "Third-round checks: no qualifying main or research update; seven public health/HTTPS endpoints returned HTTP 200.",
            "Fourth-round checks: no qualifying new main or research story; all seven public health/HTTPS endpoints returned HTTP 200.",
            "Fifth-round checks: no qualifying new main or research story; all seven public health/HTTPS endpoints returned HTTP 200. Games has reached its daily volume cap: no further Games items may be queued today.",
        ]
        for i, summary in enumerate(summaries):
            prefix += [self.section, block("heading_3", f"Title {i}"), block("paragraph", "Body", f"https://example.org/story/{i}"),
                       block("paragraph", "Editorial verification: checked"), block("paragraph", summary, "https://example.org/admin")]
        rows = scan.split_news(prefix, notes)
        self.assertEqual(len(rows), 6)
        self.assertEqual(len(notes), 8)
        self.assertTrue(all(len(r["sources"]) == 1 for r in rows))

    def test_daily_cap_status_requires_actual_cap_and_summary_exactness(self):
        status = block("paragraph", "Status: QUEUED — authorized portal write access unavailable; no publication claimed. Daily volume: Main 0/10 · Games 9/10 · Research 0/10. Games daily cap reached.")
        self.assertRaises(ValueError, scan.split_news, [status, self.section] + self.story)
        self.assertRaises(ValueError, scan.split_news, [self.section] + self.story + [
            block("paragraph", "Editorial verification: checked"),
            block("paragraph", "Third-round checks: no qualifying main or research update; seven public health/HTTPS endpoints returned HTTP 200. Publish now.")])
