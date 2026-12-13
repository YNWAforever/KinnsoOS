"""Offline release checks. No network, application builds, or on-disk exports."""

import json
import runpy
import shutil
import subprocess
import unittest
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import mock_open, patch

cut = SimpleNamespace(
    **runpy.run_path(str(Path(__file__).with_name("publisher_cutover.py")))
)
DAY = date(2026, 12, 14)
KEY = "dining/Tea-House"
OTHER = "shopping/market"
TITLE = "An afternoon at the tea house"


class PolicyTests(unittest.TestCase):
    def setUp(self):
        self.rows = {locale: [] for locale in cut.LOCALES.values()}
        self.copies = {edition: {} for edition in cut.LOCALES}
        self.aliases = {edition: {} for edition in cut.LOCALES}
        self.data = {
            "archive-data": {
                "version": 1,
                "checkedOn": DAY.isoformat(),
                "languages": self.rows,
            },
            "copy-index": self.copies,
            "filters": {},
            "article-aliases": self.aliases,
            "starters": [],
        }
        self.add("en", KEY, 20)
        self.add("zh-HK", KEY, 20, "午後茶館")
        self.add("en", OTHER, 21)

    def add(self, locale, key, number, title=TITLE):
        self.rows[locale].append([*key.split("/"), title, "2026-10-01", ""])
        self.copies[locale.lower()][key] = number
        self.data["filters"][str(number)] = [[], []]

    def project(self, env=None, day=DAY):
        return cut.project(self.data, day, env or {})

    def test_exact_join_and_filter_evidence(self):
        del self.copies["en"][KEY]
        del self.data["filters"]["21"]
        self.copies["ja"][KEY] = 20
        mapping, excluded, _ = self.project()
        self.assertEqual(len(mapping), 1)
        self.assertEqual(
            mapping[0]["canonical"], "https://www.kinnso.ai/zh-hk/articles/" + KEY
        )
        self.assertEqual(mapping[0]["path"], "/zh-HK/articles/" + KEY)
        self.assertCountEqual(
            [item["reason"] for item in excluded],
            ["no_same_language_copy", "unverified_source", "no_archive_row"],
        )

    def test_reserved_id_slug_and_persistent_cross_category_hold(self):
        self.add("en", "shopping/changed-slug", 387)
        self.add("en", "dining/" + cut.INDEX["held_slug"].upper() + "-old", 41)
        held = json.loads((cut.ROOT / "scripts/editorial-link-holds.json").read_bytes())
        edition, category, slug = (
            cut.INDEX["article"]
            .fullmatch(next(u for u in held["urls"] if "/en/articles/" in u))
            .groups()
        )
        self.assertEqual(edition, "en")
        moved = "shopping" if category == "dining" else "dining"
        self.add("en", moved + "/" + slug.upper(), 42)
        mapping, excluded, _ = self.project()
        self.assertEqual(len(mapping), 3)
        self.assertCountEqual(
            [x["reason"] for x in excluded], ["reserved", "reserved", "withdrawn"]
        )

    def test_scoped_archive_hold_expands_only_reviewed_pairs(self):
        alias = "destinations/tea-house"
        self.aliases["zh-hk"] = {alias: KEY.lower(), KEY.lower(): alias}
        for suffix in (":zh-HK", ":zh-hk", ""):
            mapping, _, _ = self.project({cut.ARCHIVE: json.dumps([alias + suffix])})
            self.assertEqual([x["locale"] for x in mapping], ["en", "en"])
        mapping, _, _ = self.project(
            {cut.ARCHIVE: json.dumps([KEY.upper().replace("DINING", "dining")])}
        )
        self.assertEqual([x["sourceId"] for x in mapping], [21])

    def test_numeric_and_place_holds_expiry_and_unresolved_scope(self):
        slug, number = next(iter(cut.PILOTS.items()))
        self.add("en", "destinations/" + slug, number)
        mapping, _, _ = self.project({cut.AGENT: '["m-plus","387"]'})
        self.assertEqual(len(mapping), 4)
        mapping, _, _ = self.project({cut.AGENT: json.dumps([f"{number}:en"])})
        self.assertEqual(len(mapping), 3)
        _, excluded, _ = self.project(day=cut.EXPIRES)
        self.assertEqual(excluded[0]["reason"], "review_expired")
        mapping, _, blocked = self.project({cut.AGENT: '["20:zh-HK"]'})
        self.assertEqual(blocked, ["zh-hk"])
        self.assertEqual({item["locale"] for item in mapping}, {"en"})
        with self.assertRaisesRegex(ValueError, "no eligible"):
            self.project({cut.AGENT: '["999999"]'})

    def test_invalid_withdrawals_fail_closed(self):
        for name, raw in [
            (cut.AGENT, '["unknown"]'),
            (cut.AGENT, "[387]"),
            (cut.ARCHIVE, '["shopping/story:fr"]'),
            (cut.ARCHIVE, '["../story"]'),
            (cut.ARCHIVE, "null"),
            (cut.AGENT, "["),
        ]:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                self.project({name: raw})

    def test_deduplicate_identical_only(self):
        self.rows["en"].append(self.rows["en"][0].copy())
        mapping, excluded, _ = self.project()
        self.assertEqual(len(mapping), 3)
        self.assertEqual(excluded[0]["reason"], "duplicate")
        for field, change in [(2, "A different title"), (1, "tea-house")]:
            self.rows["en"][-1] = self.rows["en"][0].copy()
            self.rows["en"][-1][field] = change
            with self.assertRaisesRegex(ValueError, "URL collision"):
                self.project()
        with self.assertRaisesRegex(ValueError, "duplicate JSON"):
            json.loads('{"id":20,"id":21}', object_pairs_hook=cut.unique_object)

    def test_id_collisions_and_invalid_numbers(self):
        for value in (21, 25, True, 0, 2**53, "20"):
            self.copies["en"][KEY] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.project()

    def test_ambiguous_or_damaged_alias(self):
        alias = "destinations/tea-house"
        self.aliases["en"] = {alias: KEY.lower()}
        with self.assertRaisesRegex(ValueError, "alias pair"):
            self.project()
        self.aliases["en"][KEY.lower()] = alias
        self.add("en", alias, 31)
        with self.assertRaisesRegex(ValueError, "alias collision"):
            self.project()

    def test_malformed_archive_and_mismatched_language(self):
        original = self.rows["en"][0]
        for field, value in [
            (0, "other"),
            (1, "bad?url"),
            (1, "a%2Fb"),
            (2, "茶館"),
            (2, "<b>Tea house</b>"),
            (3, "2026-12-31"),
            (4, "fake-city"),
        ]:
            self.rows["en"][0] = original.copy()
            self.rows["en"][0][field] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.project()


class ReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data, _ = cut.inputs()
        cls.day = max(DAY, date.fromisoformat(data["archive-data"]["checkedOn"]))
        cls.files = cut.build(cls.day, {})
        cls.mapping = json.loads(cls.files["mapping.json"])
        cls.audit = json.loads(cls.files["audit.json"])

    def test_policy_constants_match_runtime(self):
        source = (cut.EDITORIAL.parent / "agent-connect/references.ts").read_text(
            encoding="utf-8"
        )
        self.assertIn(f"id: 387, slug: '{cut.INDEX['held_slug']}'", source)
        self.assertIn(f"'{cut.EXPIRES}T00:00:00Z'", source)
        self.assertEqual(set(cut.PILOTS), cut.INDEX["pilots"])
        for slug, number in cut.PILOTS.items():
            self.assertIn(f"[{number}, '{slug}'", source)
        for place in cut.PLACES:
            self.assertIn(f"['{place}',", source)

    def test_complete_unique_verified_metadata_and_replay(self):
        self.assertEqual(self.files, cut.build(self.day, {}))
        self.assertEqual(self.audit["status"], "offline-unpublished")
        data, _ = cut.inputs()
        self.assertEqual(self.audit["mapped"], len(self.mapping))
        self.assertEqual(
            self.audit["manifestCopies"], sum(map(len, data["copy-index"].values()))
        )
        self.assertEqual(
            self.audit["sourceIds"], len({x["sourceId"] for x in self.mapping})
        )
        self.assertEqual(set(self.audit["byLocale"]), set(cut.LOCALES.values()))
        self.assertEqual(
            len(self.mapping) + len(json.loads(self.files["exclusions.json"])),
            sum(map(len, data["archive-data"]["languages"].values())),
        )
        held = cut.INDEX["persistent_holds"](set())
        for item in self.mapping:
            self.assertEqual(
                set(item),
                {
                    "sourceId",
                    "locale",
                    "edition",
                    "canonical",
                    "path",
                    "title",
                    "listingTitle",
                    "published",
                },
            )
            edition, _, _ = cut.INDEX["article"].fullmatch(item["canonical"]).groups()
            key = item["canonical"].split("/articles/")[1]
            self.assertEqual(item["path"], f"/{cut.LOCALES[edition]}/articles/{key}")
            self.assertEqual(item["edition"], edition)
            self.assertEqual(data["copy-index"][edition][key], item["sourceId"])
            self.assertIn(str(item["sourceId"]), data["filters"])
            self.assertNotEqual(item["sourceId"], 387)
            self.assertNotIn(item["canonical"].lower(), held)
        for field in ("canonical", "path"):
            self.assertEqual(
                len({item[field] for item in self.mapping}), len(self.mapping)
            )

    def test_candidate_xml_exactly_covers_mapping(self):
        for name, sha in self.audit["fileSha256"].items():
            self.assertEqual(cut.digest(self.files[name]), sha)
        for locale in cut.LOCALES.values():
            root = ET.fromstring(self.files[f"candidate-{locale}.xml"])
            ns = "{" + cut.SITEMAP_NS + "}"
            self.assertEqual(root.tag, ns + "urlset")
            expected = [
                cut.TARGET + item["path"]
                for item in self.mapping
                if item["locale"] == locale
            ]
            self.assertEqual(len(root), len(expected))
            self.assertEqual(
                [loc.text for loc in root.findall(f"{ns}url/{ns}loc")], expected
            )

    @unittest.skipUnless(
        shutil.which("node"), "optional runtime comparison requires repository Node"
    )
    def test_against_bundled_journeys_reader(self):
        self.compare_reader(self.day, {}, self.mapping)
        policy = {
            cut.AGENT: '["1429:en","999999:ko"]',
            cut.ARCHIVE: '["destinations/11-cafe-in-taipei-tips:zh-HK"]',
        }
        for day in {self.day, max(self.day, cut.EXPIRES)}:
            with self.subTest(day=day):
                files = cut.build(day, policy)
                audit = json.loads(files["audit.json"])
                self.assertEqual(audit["blockedEditions"], ["ko"])
                self.assertNotIn("ko", audit["byLocale"])
                self.assertNotIn("candidate-ko.xml", files)
                self.compare_reader(day, policy, json.loads(files["mapping.json"]))

    def compare_reader(self, day, policy, mapping):
        # Only the two local withdrawal settings are supplied. No feed access.
        script = """
            import {readArchive} from './apps/journeys/lib/editorial/archive.ts';
            import {nativePath,copyId} from './apps/journeys/lib/editorial/copies.ts';
            import {publicLanguages} from './apps/journeys/lib/seo/public-language.ts';
            Date.now = () => Date.parse(process.argv[1] + 'T00:00:00Z');
            const env = JSON.parse(process.argv[2]);
            const expected = {};
            for (const locale of publicLanguages) {
                const archive = await readArchive(locale, env);
                for (const row of archive.search('')) {
                    const path = nativePath(row, {KINNSO_NATIVE_ARTICLES_ENABLED:'true'});
                    if (path) expected[row.url] = [path, copyId(locale, row.id), row.title, row.date];
                }
            }
            process.stdout.write(JSON.stringify(expected));
        """
        expected = json.loads(
            subprocess.check_output(
                [
                    "node",
                    "--experimental-strip-types",
                    "--input-type=module",
                    "-e",
                    script,
                    day.isoformat(),
                    json.dumps(policy),
                ],
                cwd=cut.ROOT,
                timeout=60,
            )
        )
        self.assertEqual(len(mapping), len(expected))
        for item in mapping:
            self.assertEqual(
                expected[item["canonical"]],
                [item["path"], item["sourceId"], item["title"], item["published"]],
            )

    def test_private_new_export_and_tamper_check_in_memory(self):
        directory = cut.ROOT.parent / "example-offline-export"
        files = {"audit.json": b"{}"}
        with self.assertRaisesRegex(ValueError, "outside"):
            cut.export(cut.ROOT / "apps/journeys/public", files, False)
        with (
            patch.object(Path, "mkdir") as mkdir,
            patch.object(Path, "open", mock_open()) as output,
        ):
            cut.export(directory, files, False)
            mkdir.assert_called_once_with(mode=0o700)
            output.assert_called_once_with("xb")
            output().write.assert_called_once_with(b"{}")
            mkdir.side_effect = FileExistsError
            with self.assertRaises(FileExistsError):
                cut.export(directory, files, False)
        with (
            patch.object(Path, "iterdir", return_value=[directory / "audit.json"]),
            patch.object(Path, "is_file", return_value=True),
            patch.object(Path, "is_symlink", return_value=False),
            patch.object(Path, "read_bytes", return_value=b"{}") as read,
        ):
            cut.export(directory, files, True)
            read.return_value = b"changed"
            with self.assertRaisesRegex(ValueError, "mismatch"):
                cut.export(directory, files, True)


if __name__ == "__main__":
    unittest.main()
