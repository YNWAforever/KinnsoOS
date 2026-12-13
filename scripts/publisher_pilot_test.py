"""Local checks against the actual bundled publisher inventory."""

import csv
import io
import json
import runpy
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from types import SimpleNamespace

pilot = SimpleNamespace(
    **runpy.run_path(str(Path(__file__).with_name("publisher_pilot.py")))
)
cut = pilot.cut
DAY = date(2026, 12, 14)


class PilotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = pilot.build(DAY, {})
        cls.report = json.loads(cls.files["report.json"])
        cls.pairs = json.loads(cls.files["cohorts.json"])
        cls.redirects = json.loads(cls.files["redirect-map.json"])
        cls.data, _ = cut.inputs()
        cls.mapping, cls.exclusions, _ = cut.project(cls.data, DAY, {})

    def select(self, *, mapping=None, starters=None):
        return pilot.select(
            self.mapping if mapping is None else mapping,
            self.exclusions,
            self.data["starters"] if starters is None else starters,
            self.data["filters"],
        )

    def test_fixed_counts_and_unpublished_report(self):
        report = self.report
        self.assertEqual(report["status"], "offline-unpublished")
        self.assertIsNone(report["finalOrigin"])
        self.assertTrue(report["domainConfirmationRequired"])
        self.assertFalse(report["runtimeChecked"])
        self.assertEqual(report["eligible"], len(self.mapping))
        self.assertEqual(report["mappingSha256"], cut.digest(cut.encode(self.mapping)))
        self.assertEqual(report["pilot"], 42)
        self.assertEqual(report["untouchedControls"], 42)
        self.assertEqual(report["eligibleHoldoutsIncludingControls"], len(self.mapping) - 42)
        self.assertEqual(report["otherEligibleHoldouts"], len(self.mapping) - 84)
        self.assertLess(report["pilotPercent"], 1)
        self.assertEqual(report["pilotByLocale"], dict.fromkeys(cut.LOCALES.values(), 6))
        self.assertEqual(report["pilotByCategory"], dict.fromkeys(cut.INDEX["categories"], 14))
        self.assertEqual(report["suggestedWaveSizes"], {"1": 7, "2": 21, "3": 14})
        self.assertEqual(self.pairs, self.select(mapping=self.mapping[::-1]))

    def test_exact_source_rows_whole_slugs_and_starters(self):
        eligible = {row["canonical"]: row for row in self.mapping}
        families = {}
        guides = set()
        for pair in self.pairs:
            a, b = pair["pilot"], pair["control"]
            self.assertEqual(a["locale"], b["locale"])
            gap = date.fromisoformat(a["published"]) - date.fromisoformat(b["published"])
            self.assertLessEqual(abs(gap.days), 21)
            for role in ("pilot", "control"):
                row = pair[role]
                self.assertEqual(row, eligible[row["canonical"]])
                category, slug = row["path"].split("/")[-2:]
                self.assertEqual(category, pair["category"])
                self.assertIn(pair["region"], self.data["filters"][str(row["sourceId"])][0])
                group = role, pair["wave"], row["sourceId"]
                self.assertEqual(families.setdefault(slug.lower(), group), group)
            if pair["starter"]:
                guides.add((pair["starter"], a["locale"], a["path"], a["title"]))
        self.assertEqual(len(families), 12)
        self.assertEqual(len(guides), 6)
        self.assertEqual(guides, {
            (s["key"], s["locale"], f'/{s["locale"]}/articles/{s["id"]}', s["title"])
            for s in self.data["starters"]
        })
        for role in ("pilot", "control"):
            rows = [p[role] for p in self.pairs]
            slugs = {r["path"].split("/")[-1].lower() for r in rows}
            self.assertCountEqual(rows, [
                r for r in self.mapping if r["path"].split("/")[-1].lower() in slugs
            ])

    def test_only_pilot_redirects_and_sitemap(self):
        self.assertEqual(len(self.redirects), 42)
        root = ET.fromstring(self.files["candidate-sitemap.xml"])
        self.assertEqual(root.tag, f"{{{cut.SITEMAP_NS}}}urlset")
        locations = [item[0].text for item in root]
        self.assertEqual(len(set(locations)), 42)
        self.assertEqual(locations, [r["to"] for r in self.redirects])
        for pair, redirect in zip(self.pairs, self.redirects, strict=True):
            row = pair["pilot"]
            self.assertEqual(redirect, {
                "wave": pair["wave"], "from": row["canonical"],
                "to": cut.TARGET + row["path"], "proposedStatus": 301,
            })
            if row["locale"] == "zh-HK":
                self.assertIn("/zh-hk/", redirect["from"])
                self.assertIn("/zh-HK/", redirect["to"])

    def test_no_invented_observations(self):
        sheet = csv.DictReader(io.StringIO(self.files["monitor.csv"].decode()))
        rows = list(sheet)
        self.assertEqual(len(rows), 42 * 3 * 2)
        self.assertTrue(all(not any(list(r.values())[6:]) for r in rows))
        for period in ("baseline", "followup"):
            self.assertCountEqual(
                [r["url"] for r in rows if r["period"] == period],
                [p["control"]["canonical"] for p in self.pairs]
                + [r["from"] for r in self.redirects]
                + [r["to"] for r in self.redirects],
            )

    def test_holds_and_unknown_withdrawals_stop_export(self):
        for number in (375, 304, 155):
            with self.subTest(number=number), self.assertRaisesRegex(ValueError, "excluded family"):
                pilot.build(DAY, {cut.ARCHIVE: json.dumps([pilot.KEYS[number] + ":th"])})
        with self.assertRaisesRegex(ValueError, "unresolved withdrawal"):
            pilot.build(DAY, {cut.AGENT: '["999999:ko"]'})
        with self.assertRaises(ValueError):
            pilot.build(DAY, {cut.ARCHIVE: "invalid"})

    def test_unrelated_hold_changes_inventory_only(self):
        other = next(r for r in self.mapping if r["sourceId"] not in pilot.KEYS)
        scoped = other["path"].split("/articles/")[1] + ":" + other["edition"]
        files = pilot.build(DAY, {cut.ARCHIVE: json.dumps([scoped])})
        report = json.loads(files["report.json"])
        self.assertEqual(report["eligible"], len(self.mapping) - 1)
        self.assertEqual(report["exclusions"].get("withdrawn"), 1)
        self.assertEqual(files["cohorts.json"], self.files["cohorts.json"])
        self.assertNotEqual(report["mappingSha256"], self.report["mappingSha256"])

    def test_no_replacement_or_partial_families(self):
        first = self.pairs[0]["pilot"]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            self.select(mapping=[r for r in self.mapping if r != first])
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            self.select(mapping=[*self.mapping, dict(first, sourceId=999999)])
        with self.assertRaisesRegex(ValueError, "starter set"):
            self.select(starters=self.data["starters"][:-1])
        with self.assertRaisesRegex(ValueError, "1%"):
            self.select(mapping=self.mapping[:4200])
        changed = dict(first, published="2020-01-01")
        with self.assertRaisesRegex(ValueError, "publication gap"):
            self.select(mapping=[changed if r == first else r for r in self.mapping])

    def test_fresh_private_directory_and_exact_replay(self):
        with self.assertRaisesRegex(ValueError, "outside"):
            cut.export(cut.ROOT, self.files, False)
        with tempfile.TemporaryDirectory() as parent:
            out = Path(parent) / "private"
            cut.export(out, self.files, False)
            with self.assertRaises(FileExistsError):
                cut.export(out, self.files, False)
            cut.export(out, pilot.build(DAY, {}), True)
            with self.assertRaisesRegex(ValueError, "mismatch"):
                cut.export(out, pilot.build(cut.EXPIRES, {}), True)
            extra = out / "extra"
            extra.touch()
            with self.assertRaisesRegex(ValueError, "unexpected"):
                cut.export(out, self.files, True)
            extra.unlink()
            (out / "redirect-map.json").write_bytes(b"[]")
            with self.assertRaisesRegex(ValueError, "mismatch"):
                cut.export(out, self.files, True)
            (out / "report.json").unlink()
            with self.assertRaisesRegex(ValueError, "unexpected"):
                cut.export(out, self.files, True)


if __name__ == "__main__":
    unittest.main()
