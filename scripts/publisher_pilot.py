"""Rehearse a fixed, unpublished subset of the validated publisher mapping."""

import argparse
import csv
import io
import json
import os
import runpy
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import UTC, date, datetime
from pathlib import Path
from types import SimpleNamespace

cut = SimpleNamespace(
    **runpy.run_path(str(Path(__file__).with_name("publisher_cutover.py")))
)
require = cut.require

# Freeze both sides of every match. Never refill a withdrawn or renamed family.
KEYS = {
    375: "destinations/tips-travel-korea-seoul-new-attraction-must-go",
    978: "destinations/kj-tips-must-go-korea-seoul-family-attraction",
    2389: "destinations/4-days-taipei-travel-guide",
    2392: "destinations/taipei-alternative-nightlife",
    438: "dining/tips-fnb-travel-japan-familymart-must-buy",
    923: "dining/kj-fnb-must-eat-japan-osaka-food-guide",
    304: "dining/tips-fnb-japan-711-must-buy",
    388: "dining/tips-fnb-japan-lawson-must-buy",
    228: "shopping/tips-offer-thailand-711-must-buy-food",
    1000: "shopping/kj-offer-must-buy-thailand-bangkok-shopping-item-gift-souvenir",
    357: "shopping/tips-offer-shopping-japan-daiso-must-buy-info",
    155: "shopping/tips-japan-drug-store-must-buy-beauty-cosmetic-skin-care",
}
# Suggested wave, pilot ID, unchanged control ID, common region tag.
PAIRS = (
    (1, 375, 978, "asia-kr"),
    (2, 2389, 2392, "asia-tw"),
    (2, 438, 923, "asia-jp"),
    (2, 228, 1000, "asia-th"),
    (3, 304, 388, "asia-jp"),
    (3, 357, 155, "asia-jp"),
)
GUIDES = {
    (304, "zh-HK"): "ueno-seven",
    (304, "zh-tw"): "ueno-seven",
    (438, "zh-HK"): "osaka-familymart",
    (357, "zh-HK"): "tokyo-daiso",
    (357, "zh-tw"): "tokyo-daiso",
    (228, "en"): "siam-beauty",
}


def snapshot(name, audit):
    raw = (cut.EDITORIAL / name).read_bytes()
    require(cut.digest(raw) == audit["inputSha256"][name], f"{name} changed")
    return json.loads(raw, object_pairs_hook=cut.unique_object)


def select(mapping, exclusions, starters, filters):
    ids = [number for _, pilot, control, _ in PAIRS for number in (pilot, control)]
    slugs = {key.split("/")[1].lower() for key in KEYS.values()}
    require(set(ids) == set(KEYS) and len(ids) == len(slugs), "overlapping families")
    require(len(PAIRS) * len(cut.LOCALES) * 100 < len(mapping), "pilot reaches 1%")
    for item in exclusions:
        if item["reason"] != "duplicate":
            slug = item["key"].split("/")[1].lower()
            require(slug not in slugs, "excluded family member")

    members = {}
    for row in mapping:
        number = row["sourceId"]
        key = row["path"].split("/articles/")[1]
        if number in KEYS or key.split("/")[1].lower() in slugs:
            require(KEYS.get(number) == key, "changed or ambiguous pilot/control slug")
            members[number, row["locale"]] = row
    require(
        set(members) == {(n, locale) for n in KEYS for locale in cut.LOCALES.values()},
        "incomplete pilot/control family",
    )

    plans = {(s["id"], s["locale"]): s for s in starters}
    expected = {(KEYS[n], locale) for n, locale in GUIDES}
    require(set(plans) == expected, "starter set changed")
    for (number, locale), guide in GUIDES.items():
        plan = plans[KEYS[number], locale]
        row = members[number, locale]
        require(
            plan["key"] == guide
            and row["listingTitle"] == plan["original"]
            and row["title"] == plan["title"],
            "starter identity or title changed",
        )

    result = []
    for wave, pilot, control, region in PAIRS:
        category = KEYS[pilot].split("/")[0]
        require(
            KEYS[control].startswith(category + "/")
            and all(region in filters[str(i)][0] for i in (pilot, control)),
            "control category or region mismatch",
        )
        for locale in cut.LOCALES.values():
            candidate, unchanged = members[pilot, locale], members[control, locale]
            published = date.fromisoformat(candidate["published"])
            gap = published - date.fromisoformat(unchanged["published"])
            require(abs(gap.days) <= 21, "control publication gap exceeds 21 days")
            result.append({
                "wave": wave,
                "category": category,
                "region": region,
                "starter": GUIDES.get((pilot, locale)),
                "pilot": candidate,
                "control": unchanged,
            })
    return result


def monitor(pairs):
    """Blank observation sheet. Keep old and candidate evidence separate."""
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")
    metrics = [
        "windowStart", "windowEnd", "evidence", "status", "hops", "declaredCanonical",
        "googleCanonical", "indexed", "clicks", "impressions", "ctr", "position",
        "organicSessions", "conversions", "botRequests", "bot5xx",
    ]
    writer.writerow(["pilotId", "locale", "wave", "role", "url", "period", *metrics])
    for pair in pairs:
        row = pair["pilot"]
        for role, url in (
            ("original", row["canonical"]),
            ("candidate", cut.TARGET + row["path"]),
            ("control", pair["control"]["canonical"]),
        ):
            for period in ("baseline", "followup"):
                writer.writerow([
                    row["sourceId"], row["locale"], pair["wave"], role, url, period,
                    *([""] * len(metrics)),
                ])
    return output.getvalue().encode()


def build(as_of, env):
    full = cut.build(as_of, env)
    audit = json.loads(full["audit.json"])
    require(not audit["blockedEditions"], "unresolved withdrawal scope")
    mapping = json.loads(full["mapping.json"])
    pairs = select(
        mapping,
        json.loads(full["exclusions.json"]),
        snapshot("starters.json", audit),
        snapshot("filters.json", audit),
    )
    redirects = []
    sitemap = ET.Element("urlset", xmlns=cut.SITEMAP_NS)
    for pair in pairs:
        row = pair["pilot"]
        target = cut.TARGET + row["path"]
        redirects.append({
            "wave": pair["wave"],
            "from": row["canonical"],
            "to": target,
            "proposedStatus": 301,
        })
        ET.SubElement(ET.SubElement(sitemap, "url"), "loc").text = target
    files = {
        "cohorts.json": cut.encode(pairs),
        "redirect-map.json": cut.encode(redirects),
        "candidate-sitemap.xml": ET.tostring(
            sitemap, encoding="utf-8", xml_declaration=True
        ),
        "monitor.csv": monitor(pairs),
    }
    report = {
        "status": "offline-unpublished",
        "asOf": audit["asOf"],
        "checkedOn": audit["checkedOn"],
        "sourceOrigin": cut.SOURCE,
        "candidateOrigin": cut.TARGET,
        "unchangedLegacyOrigin": "https://remix-kinnso-web.vercel.app",
        "finalOrigin": None,
        "domainConfirmationRequired": True,
        "runtimeChecked": False,
        "observations": "uncollected",
        "eligible": len(mapping),
        "eligibleByLocale": audit["byLocale"],
        "eligibleSourceIds": audit["sourceIds"],
        "eligibleByCategory": Counter(r["path"].split("/")[-2] for r in mapping),
        "exclusions": audit["exclusions"],
        "pilot": len(pairs),
        "pilotPercent": round(100 * len(pairs) / len(mapping), 4),
        "starterEditions": sum(bool(p["starter"]) for p in pairs),
        "pilotFamilies": len(PAIRS),
        "pilotByLocale": Counter(p["pilot"]["locale"] for p in pairs),
        "pilotByCategory": Counter(p["category"] for p in pairs),
        "suggestedWaveSizes": Counter(p["wave"] for p in pairs),
        "untouchedControls": len(pairs),
        "eligibleHoldoutsIncludingControls": len(mapping) - len(pairs),
        "otherEligibleHoldouts": len(mapping) - 2 * len(pairs),
        "cutoverAuditSha256": cut.digest(full["audit.json"]),
        "mappingSha256": audit["fileSha256"]["mapping.json"],
        "withdrawalSha256": audit["withdrawalSha256"],
        "pilotScriptSha256": cut.digest(Path(__file__).read_bytes()),
        "fileSha256": {name: cut.digest(raw) for name, raw in files.items()},
    }
    files["report.json"] = cut.encode(report)
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument(
        "--as-of", type=date.fromisoformat, default=datetime.now(UTC).date()
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--out", type=Path, help="new private directory outside checkout")
    mode.add_argument("--verify", type=Path, help="rebuild and compare a private export")
    args = parser.parse_args()
    try:
        files = build(args.as_of, os.environ)
        directory = args.out or args.verify
        if directory:
            require(not directory.drive.startswith("\\\\"), "choose a local directory")
            require(not directory.is_symlink(), "directory must not be a symlink")
            cut.export(directory, files, bool(args.verify))
        print(files["report.json"].decode(), end="")
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
