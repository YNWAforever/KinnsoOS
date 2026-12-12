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

parser = ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="Offline public metadata package")
parser.add_argument("--as-of", type=date.fromisoformat, required=True)
parser.add_argument("--out", type=Path, required=True, help="New candidate JSON path")
args = parser.parse_args()
p = args.source.resolve(strict=True)
if args.as_of > datetime.now(timezone(timedelta(hours=8))).date():
    parser.error("The check date cannot be in the future")
snapshot = args.as_of.isoformat()
hk = timezone(timedelta(hours=8))
cutoff = datetime.combine(
    args.as_of + timedelta(days=1), time.min, tzinfo=hk
).timestamp()
world = Path(__file__).resolve().parents[1] / "apps/journeys/lib/places/world-data.json"
langs = ["en", "zh-HK", "zh-tw", "zh-cn", "ja", "ko", "th"]
c = Counter()
fresh = Counter(row[0] for row in json.loads((p / "fresh-links.json").read_bytes()))
allowed = {url for url, count in fresh.items() if count == 1}
raw = json.loads(world.read_bytes())
cities = raw["cities"]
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


known = defaultdict(dict)
discrepancies = []
excluded = (
    set(json.loads((p / "link-holds.json").read_bytes()))
    if (p / "link-holds.json").exists()
    else set()
)

# Require every declared page. Empty or missing languages never silently replace a release.
files = sorted((p / "lists").glob("*.json"))
pages = {}
for file in files:
    record = json.loads(file.read_bytes())
    path = re.fullmatch(
        r"https://www\.kinnso\.ai/(en|zh-hk|zh-tw|zh-cn|ja|ko|th)/articles/(destinations|dining|shopping)(?:\?page=([1-9]\d*))?",
        record["url"],
    )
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
if len(pages) != len(langs) * 3 or any(
    len(found) != total for total, found in pages.values()
):
    raise ValueError("incomplete listing export")
for f in files:
    x = json.loads(f.read_bytes())
    lang, category = x["url"].split("/")[3], x["url"].split("/")[5].split("?")[0]
    locale = "zh-HK" if lang == "zh-hk" else lang
    for url, title, stamp, regions in x["rows"]:
        c["listed"] += 1
        if (
            url in excluded
            or url not in allowed
            or "tips-travel-taiwan-taipei-101-info" in url
        ):
            c["unconfirmed"] += 1
            continue
        slug = url.split("/")[-1]
        if (
            not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,115}", slug)
            or len(url) > 180
            or url != f"https://www.kinnso.ai/{lang}/articles/{category}/{slug}"
        ):
            c["url"] += 1
            continue
        title = unicodedata.normalize("NFC", html.unescape(title))
        title = " ".join(
            "".join(
                ch for ch in title if unicodedata.category(ch) not in ["Cc", "Cf", "Cs"]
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
for l in langs:
    out[l] = sorted(known[l].values(), key=lambda r: (r[0], r[1]))
    counts = Counter(x for r in out[l] for x in r[4].split())
    print(l, len(out[l]), len(counts), "city matches", sum(1 for r in out[l] if r[4]))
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
