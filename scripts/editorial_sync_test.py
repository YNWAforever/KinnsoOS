"""Offline contract checks, including an entire miniature 7 x 3 refresh."""

import html
import json
import runpy
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[1]
sync = runpy.run_path(str(ROOT / "scripts/editorial-sync.py"))
ORIGIN = "https://www.kinnso.ai/"
TODAY = date(2026, 12, 13)
TITLES = {
    "en": "A Tokyo guide",
    "zh-HK": "東京旅遊指南",
    "zh-cn": "东京旅游指南",
    "zh-tw": "東京旅遊指南",
    "ko": "도쿄 여행 안내",
    "th": "เที่ยวโตเกียว",
    "ja": "東京の旅ガイド",
}


class SourceTests(unittest.TestCase):
    def setUp(self):
        self.url = ORIGIN + "en/articles/dining"
        self.post = {
            "url": self.url + "/tokyo",
            "title": "A & B guide",
            "publishedAt": 1700000000,
            "regions": [{"value": "jp-tk", "label": "Tokyo", "internal": "omit"}],
            "body": "omit",
            "author": "omit",
        }
        self.state = {
            "component": "articles/dining/IndexPage",
            "props": {
                "locale": "en",
                "articles": {
                    "current_page": 1,
                    "last_page": 2,
                    "data": [self.post],
                    "next_page_url": "https://invalid.example/",
                },
            },
        }

    def parse(self):
        page = html.escape(json.dumps(self.state))
        return sync["parse_listing"](
            f'<div data-page="{page}"></div>', "en", "dining", 1
        )

    def test_only_public_projection_and_fixed_pagination(self):
        self.assertEqual(
            self.parse(),
            {
                "url": self.url,
                "totalPages": 2,
                "rows": [
                    [self.post["url"], "A & B guide", 1700000000, [["jp-tk", "Tokyo"]]]
                ],
            },
        )
        self.assertEqual(sync["listing_url"]("en", "dining", 2), self.url + "?page=2")

    def test_wrong_language_page_component_and_noncanonical_url_fail(self):
        for obj, field, replacement in [
            (self.state, "component", "articles/shopping/IndexPage"),
            (self.state["props"], "locale", "ja"),
            (self.state["props"]["articles"], "current_page", True),
            (self.state["props"]["articles"], "data", []),
            (self.post, "url", "https://www.kinnso.ai.example/en/articles/dining/x"),
            (self.post, "url", self.url + "/a?url=bad"),
        ]:
            with (
                self.subTest(field=field),
                patch.dict(obj, {field: replacement}),
                self.assertRaises(ValueError),
            ):
                self.parse()

    def test_namespaced_sitemap_retains_duplicates_and_checks_locale(self):
        entry = f"<url><loc>{self.post['url']}</loc><lastmod>2026-10-09</lastmod></url>"
        xml = f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{entry * 2}</urlset>'
        self.assertEqual(len(sync["parse_sitemap"](xml, "en")), 2)
        for bad in (
            xml.replace("/en/", "/ja/"),
            xml.replace("urlset", "sitemapindex"),
            "<!DOCTYPE urlset>" + xml,
            xml.replace("</loc>", "</loc><loc/>"),
        ):
            with self.assertRaises(ValueError):
                sync["parse_sitemap"](bad, "en")

    def test_no_redirects_or_arbitrary_destinations_and_shared_backoff(self):
        client = sync["PublicReader"]()
        self.assertIsNone(
            sync["NoRedirect"]().redirect_request(
                None, None, 302, "", {}, "https://example.org"
            )
        )
        response = Mock(status=200, headers={}, read=Mock(return_value=b"ok"))
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        response.geturl.side_effect = [self.url, ORIGIN + "ja/sitemap-post.xml"]
        limited = HTTPError(self.url, 429, "busy", {"Retry-After": "75"}, None)
        with (
            patch.object(
                client.opener, "open", side_effect=[limited, response, response]
            ) as get,
            patch("time.sleep") as sleep,
            patch("time.monotonic", return_value=10),
        ):
            for url in (
                "http://www.kinnso.ai/en/sitemap-post.xml",
                self.post["url"],
                self.url + "?page=0",
            ):
                with self.assertRaises(ValueError):
                    client.read(url)
            client.read(self.url)
            client.read(ORIGIN + "ja/sitemap-post.xml")
            self.assertEqual(get.call_count, 3)
            self.assertEqual(
                [round(c.args[0], 2) for c in sleep.call_args_list], [75, 1.35]
            )

    def test_stale_response_stops_before_parsing(self):
        client = sync["PublicReader"]()
        response = Mock(status=200, headers={"Age": "86401"})
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        response.geturl.return_value = self.url
        with (
            patch.object(client.opener, "open", return_value=response),
            self.assertRaisesRegex(ValueError, "stale"),
        ):
            client.read(self.url)
        response.read.assert_not_called()

    def test_mock_crawl_uses_all_21_directories_and_seven_sitemaps(self):
        responses = {}
        for locale, title in TITLES.items():
            lang = locale.lower()
            entries = []
            for category in ("destinations", "shopping", "dining"):
                url = f"{ORIGIN}{lang}/articles/{category}"
                for n in (1, 2):
                    target = url + f"/{category}-{n}"
                    entries.append(
                        f"<url><loc>{target}</loc><lastmod>2026-10-09</lastmod></url>"
                    )
                    state = {
                        "component": f"articles/{category}/IndexPage",
                        "props": {
                            "locale": locale,
                            "articles": {
                                "current_page": n,
                                "last_page": 2,
                                "next_page_url": "https://invalid.example",
                                "data": [{**self.post, "url": target, "title": title}],
                            },
                        },
                    }
                    key = url if n == 1 else url + "?page=2"
                    responses[key] = (
                        '<div data-page="' + html.escape(json.dumps(state)) + '"></div>'
                    )
            responses[f"{ORIGIN}{lang}/sitemap-post.xml"] = (
                "<urlset>" + "".join(entries) + "</urlset>"
            )
        with patch.object(sync["PublicReader"], "read", side_effect=responses.pop):
            pages, links, holds = sync["harvest"]()
        self.assertFalse(responses)
        self.assertFalse(holds)
        self.assertEqual((len(pages), len(links)), (42, 42))
        rows, _ = sync["index"]["build_index"](pages, links, holds, TODAY)
        self.assertEqual(
            {lang: len(records) for lang, records in rows.items()},
            dict.fromkeys(TITLES, 6),
        )


class FeedTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=ROOT)
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.source = self.path / "package"
        (self.source / "lists").mkdir(parents=True)
        self.out = self.path / "output"
        self.links = []
        self.rows = {}
        for locale, title in TITLES.items():
            self.rows[locale] = []
            for category in ("destinations", "dining", "shopping"):
                base = f"{ORIGIN}{locale.lower()}/articles/{category}"
                rows = []
                for n in range(21):
                    slug = f"{category}-{n}"
                    url = base + "/" + slug
                    rows.append([url, title, 1700000000, [["jp-tk", "Tokyo"]]])
                    self.links.append([url, "2026-10-09"])
                    self.rows[locale].append(
                        [category, slug, title, "2023-11-15", "Q1490"]
                    )
                self.save(
                    category + "-" + locale,
                    {"url": base, "totalPages": 1, "rows": rows},
                )
        self.snapshot = {
            "version": 1,
            "checkedOn": TODAY.isoformat(),
            "languages": self.rows,
        }

    def save(self, name, record):
        (self.source / "lists" / (name + ".json")).write_text(
            json.dumps(record), encoding="utf8"
        )

    def build(self, previous=None, checked=TODAY):
        (self.source / "fresh-links.json").write_text(
            json.dumps(self.links), encoding="utf8"
        )
        with patch(
            "urllib.request.OpenerDirector.open", side_effect=AssertionError("network")
        ):
            sync["generate"](self.source, self.out, previous, checked, self.snapshot)

    def test_complete_offline_generation_preserves_tuples_and_holds(self):
        (self.source / "link-holds.json").write_text(json.dumps([self.links[0][0]]))
        held = ORIGIN + "en/articles/dining/tips-travel-taiwan-taipei-101-info"
        page = json.loads((self.source / "lists/dining-en.json").read_bytes())
        page["rows"].append([held, "Taipei travel guide", 1700000000, []])
        self.links.append([held, "2026-10-09"])
        self.save("dining-en", page)
        self.build()
        self.assertEqual(
            {
                f.relative_to(self.out).as_posix()
                for f in self.out.rglob("*")
                if f.is_file()
            },
            {"vercel.json"} | {f"archive/{locale}.json" for locale in TITLES},
        )
        for locale in TITLES:
            record = json.loads(
                (self.out / "archive" / (locale + ".json")).read_bytes()
            )
            rows = self.rows[locale][1 if locale == "en" else 0 :]
            self.assertEqual(
                record,
                {
                    "version": 1,
                    "locale": locale,
                    "checkedOn": TODAY.isoformat(),
                    "rows": sorted(rows),
                },
            )
        self.assertEqual(
            json.loads((self.out / "vercel.json").read_bytes()),
            {"git": {"deploymentEnabled": {"codex/editorial-feed": False}}},
        )

    def test_missing_sitemap_id_withdraws_but_listing_loss_or_ambiguity_aborts(self):
        missing = self.links.pop(0)
        self.build()
        previous = self.out
        self.assertEqual(
            len(json.loads((previous / "archive/en.json").read_bytes())["rows"]), 62
        )
        self.out = self.path / "new"
        self.links.append(self.links[0])
        with self.assertRaises(ValueError):
            self.build(previous)
        self.links[-1] = missing
        page = json.loads((self.source / "lists/destinations-en.json").read_bytes())
        page["rows"].pop(1)
        self.save("destinations-en", page)
        with self.assertRaises(ValueError):
            self.build(previous)
        self.assertFalse(self.out.exists())

    def test_pilot_omission_survives_replayed_source_for_that_locale(self):
        pilot = "cheap-things-to-do-taipei"
        page = json.loads((self.source / "lists/destinations-en.json").read_bytes())
        link = page["url"] + "/" + pilot
        page["rows"][0][0] = link
        self.rows["en"][0][1] = pilot
        self.save("destinations-en", page)
        self.links.pop(0)
        self.build()
        previous = self.out
        self.links.append([link, "2026-10-09"])
        self.out = self.path / "replay"
        self.build(previous)
        rows = json.loads((self.out / "archive/en.json").read_bytes())["rows"]
        self.assertEqual(len(rows), 62)
        self.assertNotIn(pilot, {r[1] for r in rows})

    def test_new_slug_does_not_allow_ambiguous_or_overlapping_listings(self):
        page = json.loads((self.source / "lists/dining-ja.json").read_bytes())
        row = page["rows"][0]
        page["rows"].append(row)
        self.save("dining-ja", page)
        with self.assertRaisesRegex(ValueError, "overlapping"):
            self.build()
        alias = row[0].replace("dining-0", "destinations-0")
        page["rows"][-1] = [alias, *row[1:]]
        self.links.append([alias, "2026-10-09"])
        self.save("dining-ja", page)
        with self.assertRaisesRegex(ValueError, "identity"):
            self.build()
        self.assertFalse(self.out.exists())

    def test_category_drop_even_with_replacements_blocks_release(self):
        page = json.loads((self.source / "lists/destinations-en.json").read_bytes())
        for i in range(2):
            page["rows"][i][0] += "-new"
            self.links[i][0] += "-new"
        self.save("destinations-en", page)
        with self.assertRaises(ValueError):
            self.build()
        self.assertFalse(self.out.exists())

    def test_partial_or_stale_inputs_do_not_create_output(self):
        with self.assertRaises(ValueError):
            self.build(checked=TODAY - timedelta(days=1))
        self.links[0][1] = "2020-01-01"
        with self.assertRaises(ValueError):
            self.build()
        self.links[0][1] = "2026-10-09"
        page = json.loads((self.source / "lists/dining-th.json").read_bytes())
        page["totalPages"] = 2
        self.save("dining-th", page)
        with self.assertRaises(ValueError):
            self.build()
        self.assertFalse(self.out.exists())

    def test_previous_must_have_one_generation_valid_ids_and_all_locales(self):
        self.build()
        previous = self.out
        self.out = self.path / "new"
        file = previous / "archive/en.json"
        old = json.loads(file.read_bytes())
        for field, value in (
            ("locale", "ja"),
            ("version", True),
            ("checkedOn", "2026-12-12"),
            ("rows", old["rows"] + [old["rows"][0]]),
            ("rows", [[*old["rows"][0][:4], "Q0"], *old["rows"][1:]]),
        ):
            with self.subTest(field=field), self.assertRaises(ValueError):
                file.write_text(json.dumps({**old, field: value}))
                self.build(previous)
        file.unlink()
        with self.assertRaises((OSError, ValueError)):
            self.build(previous)
        self.assertFalse(self.out.exists())


class WorkflowTests(unittest.TestCase):
    def test_isolated_weekly_main_only_non_force_publication(self):
        workflow = (ROOT / ".github/workflows/editorial-sync.yml").read_text(
            encoding="utf8"
        )
        triggers = workflow.split("on:\n", 1)[1].split("permissions:", 1)[0]
        self.assertEqual(
            triggers.split(),
            [
                "schedule:",
                "-",
                "cron:",
                "'17",
                "2",
                "*",
                "*",
                "2'",
                "workflow_dispatch:",
            ],
        )
        self.assertIn(
            "github.repository == 'YNWAforever/KinnsoOS' && github.ref == 'refs/heads/main'",
            workflow,
        )
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("--live --previous", workflow)
        self.assertIn("git read-tree --empty", workflow)
        self.assertIn(
            "git --literal-pathspecs add -- archive/{en,zh-HK,zh-tw,zh-cn,ja,ko,th}.json vercel.json",
            workflow,
        )
        self.assertIn('commit-tree "$tree" -p "$base"', workflow)
        self.assertIn(
            'push --atomic origin "$commit:refs/heads/codex/editorial-feed"', workflow
        )
        self.assertNotIn("--force", workflow)
        self.assertNotIn("secrets.", workflow)


if __name__ == "__main__":
    unittest.main()
