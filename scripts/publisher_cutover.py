"""Prepare unpublished Journeys article candidates using only bundled metadata."""

import argparse
import hashlib
import json
import os
import re
import runpy
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import UTC, date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EDITORIAL = ROOT / "apps/journeys/lib/editorial"
INDEX = runpy.run_path(str(ROOT / "scripts/editorial-index.py"))
LOCALES = {locale.lower(): locale for locale in INDEX["langs"]}
SOURCE = "https://www.kinnso.ai"
TARGET = "https://kinnso-os.vercel.app"
ARCHIVE = "KINNSO_ARCHIVE_WITHDRAWALS"
AGENT = "KINNSO_AGENT_WITHDRAWALS"
SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9"

# Mirrors lib/agent-connect/references.ts. Keep the policy parity test in sync.
EXPIRES = date(2027, 1, 12)  # 00:00 UTC
PILOTS = {
    "kj-tips-must-go-hong-kong-west-kowloon-cultural-district": 1429,
    "cheap-things-to-do-taipei": 2585,
    "kj-tips-info-taiwan-taipei-maokong-gondola": 584,
    "tips-guide-taiwan-taipei-maokong-2d1n": 1571,
}
PLACES = {
    "m-plus",
    "hong-kong-palace-museum",
    "west-kowloon-harbour-walk",
    "raohe-night-market",
    "taipei-zoo",
    "taipei-riverside-cycling",
    "maokong-gondola",
    "zhinan-temple",
    "zhangshu-trail",
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inputs():
    hashes = {}
    data = {}
    for name in (
        "archive-data",
        "copy-index",
        "filters",
        "article-aliases",
        "starters",
    ):
        path = EDITORIAL / f"{name}.json"
        raw = path.read_bytes()
        hashes[path.name] = digest(raw)
        data[name] = json.loads(raw, object_pairs_hook=unique_object)
    holds = ROOT / "scripts/editorial-link-holds.json"
    raw = holds.read_bytes()
    hashes[holds.name] = digest(raw)
    data["link-holds"] = json.loads(raw, object_pairs_hook=unique_object)
    for path in (Path(__file__), ROOT / "scripts/editorial-index.py", INDEX["world"]):
        hashes[path.name] = digest(path.read_bytes())
    return data, hashes


def valid_key(key):
    return INDEX["article"].fullmatch(f"{SOURCE}/en/articles/{key}")


def withdrawals(env, aliases):
    """Keep persistent slug holds distinct from narrower runtime archive holds."""
    urls = INDEX["persistent_holds"](set())
    blocked = set()
    numeric = set()
    for name in (ARCHIVE, AGENT):
        value = env.get(name, "[]")
        require(len(value) <= 8192, f"oversize {name}")
        entries = json.loads(value)
        require(type(entries) is list and len(entries) <= 100, f"invalid {name}")
        for entry in entries:
            require(isinstance(entry, str), f"invalid {name}")
            key, scoped, language = entry.partition(":")
            if language == "zh-HK":
                language = "zh-hk"
            require(not scoped or language in LOCALES, f"invalid scope in {name}")
            editions = [language] if scoped else LOCALES
            if name == ARCHIVE:
                require(valid_key(key), f"invalid key in {name}")
                key = key.lower()
                for edition in editions:
                    for item in {key, aliases[edition].get(key, key)}:
                        urls.add(f"{SOURCE}/{edition}/articles/{item}")
            elif key not in PLACES:
                require(re.fullmatch("[1-9][0-9]{0,99}", key), f"invalid ID in {name}")
                number = int(key)
                if number in PILOTS.values() or number == 387:
                    numeric.update((edition, number) for edition in editions)
                else:
                    # archive.ts cannot safely resolve other legacy IDs.
                    blocked.update(editions)
    return urls, numeric, blocked


def validate_manifests(copies, aliases, filters):
    require(set(copies) == set(aliases) == set(LOCALES), "unexpected edition set")
    require(isinstance(filters, dict), "invalid filters")
    for source, pair in filters.items():
        require(
            re.fullmatch("[1-9][0-9]*", source)
            and type(pair) is list
            and len(pair) == 2
            and all(
                type(group) is list and all(isinstance(tag, str) for tag in group)
                for group in pair
            ),
            "invalid verified source metadata",
        )
    by_id, by_key = {}, {}
    for edition, manifest in copies.items():
        links = aliases[edition]
        require(
            isinstance(links, dict) and isinstance(manifest, dict), "invalid manifest"
        )
        for key, other in links.items():
            require(
                isinstance(other, str)
                and valid_key(key)
                and valid_key(other)
                and key == key.lower()
                and key != other
                and links.get(other) == key
                and key.split("/")[1] == other.split("/")[1],
                f"invalid alias pair in {edition}",
            )
        used = set()
        for key, number in manifest.items():
            require(
                valid_key(key) and type(number) is int and 0 < number < 2**53,
                f"invalid copy in {edition}",
            )
            slug = key.split("/")[1]
            if number == 387 or INDEX["reserved_alias"](slug):
                continue
            require(
                number not in used
                and by_id.get(number, key) == key
                and by_key.get(key.lower(), number) == number,
                f"source identity collision at {edition}/{key} ({number})",
            )
            require(
                PILOTS.get(slug, number) == number
                and (number not in PILOTS.values() or slug in PILOTS),
                f"pilot identity mismatch at {edition}/{key}",
            )
            by_id[number] = key
            by_key[key.lower()] = number
            used.add(number)


def check_title(locale, title):
    require(
        isinstance(title, str)
        and title.strip() == title
        and not re.search(
            r"[<>\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]", title
        )
        and len(title.encode("utf-16-le")) <= 900
        and INDEX["confirm"](locale, title),
        f"invalid title or language in {locale}",
    )


def listings(rows, locale, checked, links, excluded):
    require(type(rows) is list, f"invalid archive in {locale}")
    seen = {}
    for row in rows:
        require(
            type(row) is list
            and len(row) == 5
            and all(isinstance(x, str) for x in row),
            f"invalid row in {locale}",
        )
        category, slug, title, published, group = row
        key = f"{category}/{slug}"
        require(valid_key(key), f"invalid article path in {locale}")
        cities = group.split(" ") if group else []
        require(
            len(cities) == len(set(cities)) <= 32
            and all(c in INDEX["directory"] for c in cities)
            and date.fromisoformat(published).isoformat() == published <= checked,
            f"invalid metadata at {locale}/{key}",
        )
        check_title(locale, title)
        folded = key.lower()
        if folded in seen:
            require(seen[folded] == row, f"URL collision at {locale}/{key}")
            excluded.append({"locale": locale, "key": key, "reason": "duplicate"})
            continue
        require(links.get(folded) not in seen, f"alias collision at {locale}/{key}")
        seen[folded] = row
        yield key, slug, title, published


def project(data, as_of, env):
    archive, copies = data["archive-data"], data["copy-index"]
    aliases, filters = data["article-aliases"], data["filters"]
    validate_manifests(copies, aliases, filters)
    checked = archive["checkedOn"]
    require(
        type(archive["version"]) is int
        and archive["version"] == 1
        and date.fromisoformat(checked).isoformat() == checked <= as_of.isoformat()
        and set(archive["languages"]) == set(LOCALES.values()),
        "invalid archive snapshot",
    )
    urls, numeric, blocked = withdrawals(env, aliases)
    starters = {}
    for plan in data["starters"]:
        identity = plan["locale"], plan["id"]
        require(identity not in starters, "duplicate starter")
        starters[identity] = plan
    mapping, excluded = [], []
    for edition, locale in LOCALES.items():
        rows = archive["languages"][locale]
        unmatched = set(copies[edition])
        for key, slug, title, published in listings(
            rows, locale, checked, aliases[edition], excluded
        ):
            unmatched.discard(key)
            number = copies[edition].get(key)
            url = f"{SOURCE}/{edition}/articles/{key}"
            if number == 387 or INDEX["reserved_alias"](slug):
                reason = "reserved"
            elif url.lower() in urls or (edition, number) in numeric:
                reason = "withdrawn"
            elif edition in blocked:
                reason = "unresolved_withdrawal"
            elif slug in PILOTS and as_of >= EXPIRES:
                reason = "review_expired"
            elif number is None:
                reason = "no_same_language_copy"
            elif str(number) not in filters:
                reason = "unverified_source"
            else:
                plan = starters.get((locale, key))
                native = plan["title"] if plan and title == plan["original"] else title
                check_title(locale, native)
                mapping.append(
                    {
                        "sourceId": number,
                        "edition": edition,
                        "locale": locale,
                        "canonical": url,
                        "path": f"/{locale}/articles/{key}",
                        "listingTitle": title,
                        "title": native,
                        "published": published,
                    }
                )
                continue
            excluded.append({"locale": locale, "key": key, "reason": reason})
        for key in sorted(unmatched):
            excluded.append({"locale": locale, "key": key, "reason": "no_archive_row"})
    mapping.sort(key=lambda item: item["canonical"])
    require(mapping, "no eligible copies")
    for field in ("canonical", "path"):
        require(
            len({item[field].lower() for item in mapping}) == len(mapping),
            f"duplicate {field}",
        )
    return mapping, excluded, sorted(blocked)


def encode(value):
    return (
        json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    ).encode()


def build(as_of, env):
    data, hashes = inputs()
    mapping, excluded, blocked = project(data, as_of, env)
    # The shared editorial policy reads the hold list itself. Reject concurrent edits.
    holds = ROOT / "scripts/editorial-link-holds.json"
    require(digest(holds.read_bytes()) == hashes[holds.name], "withdrawals changed")
    files = {"mapping.json": encode(mapping), "exclusions.json": encode(excluded)}
    counts = Counter(item["locale"] for item in mapping)
    for locale, count in sorted(counts.items()):
        root = ET.Element("urlset", xmlns=SITEMAP_NS)
        for item in mapping:
            if item["locale"] == locale:
                ET.SubElement(ET.SubElement(root, "url"), "loc").text = (
                    TARGET + item["path"]
                )
        xml = ET.tostring(root, encoding="utf-8", xml_declaration=True)
        require(count <= 50000 and len(xml) <= 52428800, f"split sitemap for {locale}")
        files[f"candidate-{locale}.xml"] = xml
    report = {
        "status": "offline-unpublished",
        "asOf": as_of.isoformat(),
        "checkedOn": data["archive-data"]["checkedOn"],
        "candidateOrigin": TARGET,
        "archiveRows": sum(map(len, data["archive-data"]["languages"].values())),
        "manifestCopies": sum(map(len, data["copy-index"].values())),
        "persistentHolds": len(set(data["link-holds"]["urls"])),
        "aliasPairs": sum(map(len, data["article-aliases"].values())) // 2,
        "mapped": len(mapping),
        "byLocale": counts,
        "sourceIds": len({item["sourceId"] for item in mapping}),
        "exclusions": Counter(item["reason"] for item in excluded),
        "blockedEditions": blocked,
        "inputSha256": hashes,
        "fileSha256": {name: digest(raw) for name, raw in files.items()},
        "withdrawalSha256": {
            key: digest(env[key].encode()) if key in env else None
            for key in (ARCHIVE, AGENT)
        },
    }
    files["audit.json"] = encode(report)
    return files


def export(directory, files, verify):
    directory = directory.resolve()
    require(
        not directory.is_relative_to(ROOT),
        "choose a private directory outside the checkout",
    )
    if verify:
        require(
            {path.name for path in directory.iterdir()} == set(files),
            "unexpected file set",
        )
        for name, content in files.items():
            path = directory / name
            require(
                path.is_file()
                and not path.is_symlink()
                and path.read_bytes() == content,
                f"candidate mismatch in {name}",
            )
    else:
        directory.mkdir(mode=0o700)
        # Write the audit last. An interrupted bundle cannot pass verification.
        for name, content in files.items():
            with (directory / name).open("xb") as output:
                output.write(content)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--as-of",
        type=date.fromisoformat,
        default=datetime.now(UTC).date(),
        help="UTC policy date for offline replay (default today)",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--out",
        type=Path,
        help="write to a new private directory outside this checkout",
    )
    mode.add_argument(
        "--verify", type=Path, help="compare an export against a fresh offline build"
    )
    args = parser.parse_args()
    try:
        files = build(args.as_of, os.environ)
        if args.out or args.verify:
            export(args.out or args.verify, files, bool(args.verify))
        print(files["audit.json"].decode(), end="")
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
