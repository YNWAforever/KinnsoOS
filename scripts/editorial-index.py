"""Build a candidate link index from approved public sitemap and listing exports.

The reader requires both sources and only writes a new candidate file. No
network, database, private CMS access, direct publication or article bodies.
"""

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
article = re.compile(
    r"https://www\.kinnso\.ai/(en|zh-hk|zh-tw|zh-cn|ja|ko|th)/articles/"
    r"(destinations|dining|shopping)/([a-zA-Z0-9][a-zA-Z0-9_-]{0,115})"
)
listing = re.compile(
    r"https://www\.kinnso\.ai/(en|zh-hk|zh-tw|zh-cn|ja|ko|th)/articles/"
    r"(destinations|dining|shopping)(?:\?page=([1-9][0-9]*))?"
)
raw = json.loads(world.read_bytes())
cities = raw["cities"]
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


def confirm(lang, t):
    han = r"[\u3400-\u9fff]"
    if lang.startswith("zh-"):
        return re.search(han, t)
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


def read_package(p):
    holds = p / "link-holds.json"
    excluded = json.loads(holds.read_bytes()) if holds.exists() else []
    if not isinstance(excluded, list) or any(
        not article.fullmatch(url) for url in excluded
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


def build_index(records, links, excluded, as_of):
    cutoff = datetime.combine(
        as_of + timedelta(days=1), time.min, tzinfo=hk
    ).timestamp()
    c = Counter()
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
        fresh[url] += 1
        modified[url] = stamp
    known = defaultdict(dict)
    discrepancies = []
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
                not isinstance(pair, list)
                or len(pair) != 2
                or not all(isinstance(v, str) for v in pair)
                for pair in regions
            ):
                raise ValueError("invalid region metadata")
            slug = match[3]
            c["listed"] += 1
            if url in excluded or fresh[url] != 1 or held_slug in slug.lower():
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
            if not confirm(lang, title):
                c["language"] += 1
                continue
            if type(stamp) != int or stamp < 1262304000 or stamp >= cutoff:
                c["time"] += 1
                continue
            published = datetime.fromtimestamp(stamp, tz=hk).date().isoformat()
            if date.fromisoformat(published) > modified[url]:
                raise ValueError("sitemap predates publication")
            assigned = assign(title, regions)
            row = [category, slug, title, published, " ".join(assigned)]
            if url in known[locale]:
                if known[locale][url] != row:
                    discrepancies.append(url)
                c["repeated"] += 1
            known[locale][url] = row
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
    out, c = build_index(*read_package(p), args.as_of)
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
