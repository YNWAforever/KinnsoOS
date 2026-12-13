"""Build a candidate link index from approved public sitemap and listing exports.

The reader requires both sources and only writes a new candidate file. No
network, database, private CMS access, direct publication or article bodies.
"""

import hashlib
import html
import json
import re
import unicodedata
from argparse import ArgumentParser
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

hk = timezone(timedelta(hours=8))
world = Path(__file__).resolve().parents[1] / "apps/journeys/lib/places/world-data.json"
langs = ["en", "zh-HK", "zh-tw", "zh-cn", "ja", "ko", "th"]
categories = ("destinations", "dining", "shopping")
held_slug = "tips-travel-taiwan-taipei-101-info"
pilots = {
    "kj-tips-must-go-hong-kong-west-kowloon-cultural-district",
    "cheap-things-to-do-taipei",
    "kj-tips-info-taiwan-taipei-maokong-gondola",
    "tips-guide-taiwan-taipei-maokong-2d1n",
}
article = re.compile(
    r"https://www\.kinnso\.ai/(en|zh-hk|zh-tw|zh-cn|ja|ko|th)/articles/"
    r"(destinations|dining|shopping)/([a-zA-Z0-9][a-zA-Z0-9_-]{0,115})"
)
listing = re.compile(
    r"https://www\.kinnso\.ai/(en|zh-hk|zh-tw|zh-cn|ja|ko|th)/articles/"
    r"(destinations|dining|shopping)(?:\?page=([1-9][0-9]*))?"
)
# Editorial review on 2026-12-13 covered these identities (6c6a04ea).
# New Places entries must not silently become headline matches or direct tags.
# fmt: off
approved_cities = (
    "Q1490", "Q34600", "Q35765", "Q37951", "Q8646", "Q1867", "Q181557", "Q956",
    "Q8686", "Q15174", "Q8684", "Q16520", "Q334", "Q1861", "Q52028", "Q1865",
    "Q3630", "Q1461", "Q1858", "Q11711", "Q42941", "Q66485", "Q3037", "Q612",
    "Q3861", "Q406", "Q90", "Q84", "Q23436", "Q220", "Q2044", "Q641",
    "Q1492", "Q2807", "Q597", "Q727", "Q64", "Q1741", "Q1085", "Q1781",
    "Q1524", "Q1748", "Q1754", "Q1764", "Q81788", "Q85", "Q101625", "Q5465",
    "Q3870", "Q3761", "Q3718", "Q60", "Q62", "Q65", "Q1297", "Q24639",
    "Q172", "Q1489", "Q1563", "Q8678", "Q1486", "Q2887", "Q2868", "Q5582862",
    "Q2841", "Q2900", "Q3130", "Q3141", "Q37100", "Q23661", "Q38807", "Q490",
    "Q1726", "Q1757", "Q585", "Q169134", "Q5826", "Q1761", "Q240", "Q34664",
    "Q16572", "Q14773", "Q48320", "Q72", "Q140631", "Q1854", "Q25282", "Q38283",
    "Q170919", "Q26600", "Q30002", "Q11751", "Q245023", "Q11725", "Q20934", "Q59095",
)
# fmt: on
directory = json.loads(world.read_bytes())["cities"]
cities = {qid: directory[qid] for qid in approved_cities}
if any(
    not re.fullmatch(r"Q[1-9][0-9]*", key) or city["qid"] != key
    for key, city in cities.items()
):
    raise ValueError("invalid city identity")
# Exact publisher region tags have priority. A broad country tag requires a city name in the headline.
tags = {
    "hkmc-hk": "Q8646",
    "hkmc-mo": "Q14773",
    "tw-tp": "Q1867",
    "tw-tn": "Q140631",
    "tw-ks": "Q181557",
    "tw-tc": "Q245023",
    "jp-tk": "Q1490",
    "jp-osk": "Q35765",
    "jp-ngy": "Q11751",
    "jp-kyt": "Q34600",
    "jp-spr": "Q37951",
    "jp-fkk": "Q26600",
    "jp-nr": "Q169134",
    "kr-sl": "Q8684",
    "kr-inc": "Q20934",
    "kr-pus": "Q16520",
    "th-bkk": "Q1861",
    "th-utp": "Q170919",
    "th-cnx": "Q52028",
    "cn-sz": "Q15174",
    "cn-ch": "Q59095",
    "cn-sha": "Q8686",
    "cn-can": "Q16572",
    "cn-bjs": "Q956",
    "cn-ctu": "Q30002",
    "cn-ckg": "Q11725",
    "cn-xiy": "Q5826",
    "asia-sg": "Q334",
    "my-kul": "Q1865",
    "vn-sgn": "Q1854",
    "vn-han": "Q1858",
    "vn-dad": "Q25282",
    "ph-mnl": "Q1461",
    "ae-dxb": "Q612",
}
tags = {k: v for k, v in tags.items() if v in cities}
wider = defaultdict(list)
for id, city in cities.items():
    if id in tags.values():
        continue
    code = city["countryCode"].lower()
    cont = {
        "europe": "euro",
        "north-america": "na",
        "south-america": "na",
        "africa": "af",
        "asia": "asia",
        "oceania": "oc",
    }[city["region"]]
    for prefix in [cont + "-", cont + "-oth-"]:
        wider[prefix + code].append(id)


def match(terms, name):
    if len(name) < 2:
        return False
    return (
        re.search(
            r"(?<![a-z])" + re.escape(name.casefold()) + r"(?![a-z])", terms.casefold()
        )
        is not None
    )


def assign(title, bindings):
    out = set()
    for code, _ in bindings:
        if code in tags:
            out.add(tags[code])
        if code in wider:
            for id in wider[code]:
                labels = cities[id]["names"]
                if any(match(title, n) for n in labels.values()):
                    out.add(id)
    return sorted(out)


# Unicode 17 Script=Hiragana|Katakana|Hangul|Thai from feed.server.ts.
# Python's stdlib re lacks Script properties. Block ranges would also count
# shared punctuation and combining marks that the runtime ignores.
kana_chars = (
    r"\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fd-\u30ff"
    r"\u31f0-\u31ff\u32d0-\u32fe\u3300-\u3357\uff66-\uff6f\uff71-\uff9d"
    r"\U0001aff0-\U0001aff3\U0001aff5-\U0001affb\U0001affd-\U0001affe"
    r"\U0001b000-\U0001b122\U0001b132\U0001b150-\U0001b152"
    r"\U0001b155\U0001b164-\U0001b167\U0001f200"
)
kana_groups = re.compile(f"[{kana_chars}]+")
other_scripts = re.compile(
    f"[{kana_chars}"
    r"\u0e01-\u0e3a\u0e40-\u0e5b\u1100-\u11ff\u302e-\u302f"
    r"\u3131-\u318e\u3200-\u321e\u3260-\u327e"
    r"\ua960-\ua97c\uac00-\ud7a3\ud7b0-\ud7c6\ud7cb-\ud7fb"
    r"\uffa0-\uffbe\uffc2-\uffc7\uffca-\uffcf\uffd2-\uffd7\uffda-\uffdc]"
)


def confirm(lang, t):
    han = r"[\u3400-\u9fff]"
    if lang.startswith("zh-"):
        han_count = len(re.findall(han, t))
        normalized = unicodedata.normalize("NFKC", t)
        if not han_count or len(other_scripts.findall(normalized)) * 2 > han_count:
            return False
        # Join a single kana name across long vowels and middle dots only for grouping.
        groups = kana_groups.findall(normalized.replace("ー", "").replace("・", ""))
        return len(groups) <= 1 and not re.search(
            "ガイド|おすすめ|モデルコース", normalized
        )
    if lang == "ja":
        return re.search(r"[\u3040-\u30fe]", t)
    if lang == "th":
        return re.search(r"[\u0e00-\u0e7f]", t)
    if lang == "ko":
        return re.search(r"[\uac00-\ud7af]", t)
    return (
        len(re.findall(r"[A-Za-z]{2,}", t)) >= 2
        and len(re.findall(r"[A-Za-z]", t)) >= len(re.findall(han, t)) * 2
    )


def reserved_alias(slug):
    key = slug.lower()
    return held_slug in key or (key in pilots and slug != key)


def persistent_holds(requested):
    """Only reviewed repository changes can add or release a manual hold."""
    policy = json.loads(
        Path(__file__).with_name("editorial-link-holds.json").read_bytes()
    )
    if (
        not isinstance(policy, dict)
        or set(policy) != {"version", "urls"}
        or type(policy["version"]) is not int
        or policy["version"] != 1
        or not isinstance(policy["urls"], list)
        or any(
            not isinstance(url, str) or not article.fullmatch(url)
            for url in policy["urls"]
        )
    ):
        raise ValueError("invalid persistent withdrawal list")
    if not requested.issubset(policy["urls"]):
        raise ValueError(
            "mirror package withdrawals in the persistent editorial-link-holds.json first"
        )
    # Hold the case-insensitive slug in the original locale across category moves.
    excluded = set()
    for url in policy["urls"]:
        lang, _, slug = article.fullmatch(url).groups()
        for category in categories:
            excluded.add(
                f"https://www.kinnso.ai/{lang}/articles/{category}/{slug.lower()}"
            )
    return excluded


def valid_region(code, label):
    return (
        isinstance(code, str)
        and re.fullmatch(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*", code) is not None
        and isinstance(label, str)
        and bool(label.strip())
    )


def read_package(p):
    holds = p / "link-holds.json"
    excluded = json.loads(holds.read_bytes()) if holds.exists() else []
    if not isinstance(excluded, list) or any(
        not isinstance(url, str) or not article.fullmatch(url) for url in excluded
    ):
        raise ValueError("invalid withdrawal list")
    links = json.loads((p / "fresh-links.json").read_bytes())
    pages = (json.loads(f.read_bytes()) for f in sorted((p / "lists").glob("*.json")))
    return pages, links, set(excluded)


def checked_pages(records):
    # Require every declared page before a release can be written.
    pages = {}
    for record in records:
        path = listing.fullmatch(record["url"])
        if not path:
            raise ValueError("unapproved listing URL")
        key = path.group(1, 2)
        number = int(path[3] or 1)
        total = record["totalPages"]
        if type(total) != int or not 1 <= number <= total <= 1000:
            raise ValueError("invalid page range")
        expected, found = pages.setdefault(key, (total, set()))
        if expected != total or number in found:
            raise ValueError("inconsistent listing pages")
        found.add(number)
        if not isinstance(record["rows"], list) or not record["rows"]:
            raise ValueError("empty listing page")
        yield key[0], key[1], record["rows"]
    if len(pages) != len(langs) * len(categories) or any(
        len(found) != total for total, found in pages.values()
    ):
        raise ValueError("incomplete listing export")


def reviewed_repairs():
    records = json.loads(
        Path(__file__).with_name("editorial-repairs.json").read_bytes()
    )
    for url, row in records.items():
        hit = article.fullmatch(url)
        if (
            not hit
            or reserved_alias(hit[3])
            or hit[3] in pilots
            or len(url) > 180
            or set(row)
            != {"sourceId", "title", "published", "alias", "dates", "listingHash"}
            or type(row["sourceId"]) is not int
            or row["sourceId"] <= 0
            or row["sourceId"] == 387
            or row["alias"] not in (*categories, None)
            or row["alias"] == hit[2]
            or not isinstance(row["title"], str)
            or not 4 <= len(row["title"]) <= 310
            or not confirm(hit[1], row["title"])
            or re.search(
                r"[<>\x00-\x1f\ufffd]|https?://|www\.|[\w.]+@[\w.]+|ignore previous instructions",
                row["title"],
                re.IGNORECASE,
            )
            or date.fromisoformat(row["published"]).isoformat() != row["published"]
            or not isinstance(row["dates"], list)
            or len(row["dates"]) not in (0, 2)
            or any(date.fromisoformat(d).isoformat() != d for d in row["dates"])
            or (row["listingHash"] is None and not row["dates"])
            or (
                row["listingHash"] is not None
                and not re.fullmatch("[a-f0-9]{64}", row["listingHash"])
            )
        ):
            raise ValueError("invalid editorial repair")
    return records


def apply_repairs(known, repairs, listed, stamps, excluded):
    # A review is scoped to one language, slug and source listing. Never infer
    # authority from a duplicate count or the presence of a translated title.
    for url, proof in repairs.items():
        lang, category, slug = article.fullmatch(url).groups()
        locale = "zh-HK" if lang == "zh-hk" else lang
        alt = proof["alias"]
        source = (
            url if not alt else f"https://www.kinnso.ai/{lang}/articles/{alt}/{slug}"
        )
        dates = sorted(stamps.get(url, []))
        if (
            url.lower() in excluded
            or source.lower() in excluded
            or not dates
            or (alt and source in stamps)
            or (dates != proof["dates"] if proof["dates"] else len(dates) != 1)
            or proof["published"] > dates[-1]
        ):
            continue
        rows = listed.get(source, [])
        if proof["listingHash"] is None:
            if rows:
                continue
            regions = []
        else:
            if len(rows) != 1:
                continue
            title, timestamp, regions = rows[0]
            if not isinstance(title, str) or type(timestamp) is not int:
                continue
            if (
                hashlib.sha256(title.encode()).hexdigest() != proof["listingHash"]
                or datetime.fromtimestamp(timestamp, tz=hk).date().isoformat()
                != proof["published"]
            ):
                continue
        assigned = assign(proof["title"], regions)
        known[locale][url] = [
            category,
            slug,
            proof["title"],
            proof["published"],
            " ".join(assigned),
        ]


def reviewed_editions():
    """Public metadata from reviewed, active editions outside the category index."""
    entries = json.loads(
        Path(__file__).with_name("editorial-supplement.json").read_bytes()
    )
    result = {}
    for url, (title, published, alias) in entries.items():
        hit = article.fullmatch(url)
        if (
            not hit
            or reserved_alias(hit[3])
            or hit[3] in pilots
            or len(url) > 180
            or alias not in (*categories, "")
            or not confirm(hit[1], title)
            or not 4 <= len(title) <= 310
            or re.search(
                r"[<>\x00-\x1f\ufffd]|https?://|www\.|[\w.]+@[\w.]+|ignore previous instructions",
                title,
                re.IGNORECASE,
            )
            or date.fromisoformat(published).isoformat() != published
        ):
            raise ValueError("invalid reviewed edition")
        result[url] = (title, published, alias)
    return result


def build_index(records, links, excluded, as_of, *, live_at=None):
    cutoff = datetime.combine(
        as_of + timedelta(days=1), time.min, tzinfo=hk
    ).timestamp()
    c = Counter()
    repairs = reviewed_repairs()
    listed = defaultdict(list)
    stamps = defaultdict(list)
    fresh = Counter()
    modified = {}
    if not isinstance(links, list) or not links:
        raise ValueError("empty post sitemap")
    for pair in links:
        if not isinstance(pair, list) or len(pair) != 2:
            raise ValueError("invalid post sitemap record")
        url, lastmod = pair
        if not article.fullmatch(url) or len(url) > 180:
            raise ValueError("invalid post sitemap URL")
        stamp = date.fromisoformat(lastmod)
        if stamp.isoformat() != lastmod or stamp > as_of:
            raise ValueError("invalid sitemap date")
        stamps[url].append(lastmod)
        fresh[url] += 1
        modified[url] = stamp
    known = defaultdict(dict)
    discrepancies = []
    supplements = reviewed_editions()
    aliases = {
        url.replace(
            "/articles/" + article.fullmatch(url)[2] + "/", "/articles/" + alias + "/"
        ): url
        for url, (_, _, alias) in supplements.items()
        if alias
    }
    for lang, category, rows in checked_pages(records):
        locale = "zh-HK" if lang == "zh-hk" else lang
        for item in rows:
            if not isinstance(item, list) or len(item) != 4:
                raise ValueError("invalid listing metadata")
            url, title, stamp, regions = item
            match = article.fullmatch(url)
            if not match or match.group(1, 2) != (lang, category) or len(url) > 180:
                raise ValueError("invalid listing destination")
            if not isinstance(regions, list) or any(
                not isinstance(pair, list) or len(pair) != 2 or not valid_region(*pair)
                for pair in regions
            ):
                raise ValueError("invalid region metadata")
            slug = match[3]
            if live_at is None or (type(stamp) is int and stamp <= live_at):
                listed[url].append((title, stamp, regions))
            c["listed"] += 1
            # Post 304 is filed under destinations on the listing, while both
            # reviewed Chinese editions declare the dining URL as canonical.
            # Require a unique sitemap match and preserve both withdrawal keys.
            target_category = category
            if (
                lang in ("zh-tw", "zh-hk")
                and category == "destinations"
                and slug == "tips-fnb-japan-711-must-buy"
                and not fresh[url]
                and url.lower() not in excluded
            ):
                target_category = "dining"
                url = f"https://www.kinnso.ai/{lang}/articles/dining/{slug}"
            # A category mismatch requires independent edition review. Never move a
            # listing if its original category has since acquired a sitemap entry.
            if url in aliases and not fresh[url] and url.lower() not in excluded:
                url = aliases[url]
                target_category = article.fullmatch(url)[2]
            if url.lower() in excluded or fresh[url] != 1 or reserved_alias(slug):
                c["unconfirmed"] += 1
                continue
            title = unicodedata.normalize("NFC", html.unescape(title))
            title = " ".join(
                "".join(
                    ch
                    for ch in title
                    if unicodedata.category(ch) not in ["Cc", "Cf", "Cs"]
                ).split()
            )
            if (
                not title
                or not (4 <= len(title) <= 310)
                or re.search(
                    r"[<>\ufffd]|https?://|www\.|[\w.]+@[\w.]+|ignore previous instructions",
                    title,
                    re.IGNORECASE,
                )
            ):
                c["unsafe title"] += 1
                continue
            # A reviewed listing alias must still correspond to the same edition.
            if (
                url in supplements
                and supplements[url][2]
                and title != supplements[url][0]
            ):
                c["changed alias"] += 1
                continue
            if not confirm(lang, title):
                c["language"] += 1
                continue
            if (
                type(stamp) != int
                or stamp < 1262304000
                or stamp >= cutoff
                or (live_at is not None and stamp > live_at)
            ):
                c["time"] += 1
                continue
            published = datetime.fromtimestamp(stamp, tz=hk).date().isoformat()
            if date.fromisoformat(published) > modified[url]:
                raise ValueError("sitemap predates publication")
            assigned = assign(title, regions)
            row = [target_category, slug, title, published, " ".join(assigned)]
            if url in known[locale]:
                if known[locale][url] != row:
                    discrepancies.append(url)
                c["repeated"] += 1
            known[locale][url] = row
    # Some published stories have no category listing. Their individually
    # verified public translations still require the exact current sitemap URL.
    for url, (title, published, alias) in supplements.items():
        if alias or fresh[url] != 1 or url.lower() in excluded:
            continue
        lang, category, slug = article.fullmatch(url).groups()
        locale = "zh-HK" if lang == "zh-hk" else lang
        if url in known[locale] or published > modified[url].isoformat():
            continue
        row = [category, slug, title, published, " ".join(assign(title, []))]
        known[locale][url] = row
    apply_repairs(known, repairs, listed, stamps, excluded)
    for url in discrepancies:
        for locale in langs:
            known[locale].pop(url, None)
    out = {}
    for locale in langs:
        out[locale] = sorted(known[locale].values(), key=lambda r: (r[0], r[1]))
        counts = Counter(x for r in out[locale] for x in r[4].split())
        print(
            locale,
            len(out[locale]),
            len(counts),
            "city matches",
            sum(1 for r in out[locale] if r[4]),
        )
    return out, c


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Offline public metadata package")
    parser.add_argument("--as-of", type=date.fromisoformat, required=True)
    parser.add_argument(
        "--out", type=Path, required=True, help="New candidate JSON path"
    )
    args = parser.parse_args()
    p = args.source.resolve(strict=True)
    if args.as_of > datetime.now(hk).date():
        parser.error("The check date cannot be in the future")
    snapshot = args.as_of.isoformat()
    pages, links, requested = read_package(p)
    out, c = build_index(pages, links, persistent_holds(requested), args.as_of)
    seen = {r[0] + "/" + r[1] for l in out.values() for r in l}
    record = {"version": 1, "checkedOn": snapshot, "languages": out}
    result = (
        '{\n  "version": 1,\n  "checkedOn": "'
        + snapshot
        + '",\n  "languages": {\n'
        + ",\n".join(
            '    "'
            + l
            + '": [\n'
            + ",\n".join("      " + json.dumps(row, ensure_ascii=False) for row in rows)
            + "\n    ]"
            for l, rows in out.items()
        )
        + "\n  }\n}\n"
    )
    if not all(out.values()) or json.loads(result) != record:
        raise ValueError("incomplete output")
    with args.out.open("xb") as candidate:
        candidate.write(result.encode("utf8"))
    print(
        "Distinct paths",
        len(seen),
        "localized links",
        sum(map(len, out.values())),
        "checks",
        dict(c),
    )


if __name__ == "__main__":
    main()
