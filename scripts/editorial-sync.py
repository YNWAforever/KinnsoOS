"""Generate a complete data-only editorial feed in a new local directory.

Offline replay requires --source and the package's actual --as-of date.
Only --live performs public GETs. Git credentials and publication stay in CI.
"""

import gzip
import html
import json
import re
import runpy
import tempfile
import time
import xml.etree.ElementTree as ET
from argparse import ArgumentParser
from datetime import date, datetime
from email.utils import parsedate_to_datetime
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
# Use the same projection as the standalone, hyphenated offline CLI.
index = runpy.run_path(str(ROOT / "scripts/editorial-index.py"))
LOCALES = index["langs"]
CATEGORIES = index["categories"]
ORIGIN = "https://www.kinnso.ai/"
SITEMAPS = {f"{ORIGIN}{locale.lower()}/sitemap-post.xml" for locale in LOCALES}
# These reviewed references also have independent runtime holds and an expiry.
# Removing a pilot from a locale's feed must survive a later source replay.
PILOTS = index["pilots"]
MAX_RESPONSE = 8 * 1024 * 1024
PACE = 1.35
VERCEL = {"git": {"deploymentEnabled": {"codex/editorial-feed": False}}}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def backoff(header, attempt):
    if header:
        if header.isdigit():
            return max(30, int(header))
        return max(30, parsedate_to_datetime(header).timestamp() - time.time())
    return 60 * 2**attempt


class PublicReader:
    """One clock for every request, including retries and locale changes."""

    def __init__(self):
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        self.next_request = 0

    def read(self, url):
        if url not in SITEMAPS and not index["listing"].fullmatch(url):
            raise ValueError("unexpected request target")
        request = Request(
            url,
            headers={
                "User-Agent": "KinnsoOS/1.1 (Kinnso public editorial link verification)",
                "Accept": "application/xml,text/xml"
                if url in SITEMAPS
                else "text/html",
                "Accept-Encoding": "gzip",
                "Cache-Control": "no-cache",
            },
        )
        for attempt in range(4):
            delay = self.next_request - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            self.next_request = time.monotonic() + PACE
            try:
                with self.opener.open(request, timeout=35) as response:
                    if response.geturl() != url or response.status != 200:
                        raise ValueError("unexpected source response")
                    dated = response.headers.get("Date")
                    if not 0 <= int(response.headers.get("Age", "0")) <= 86400 or (
                        dated
                        and abs(time.time() - parsedate_to_datetime(dated).timestamp())
                        > 86400
                    ):
                        raise ValueError("stale source response")
                    stream = response
                    if response.headers.get("Content-Encoding") == "gzip":
                        stream = gzip.GzipFile(fileobj=response)
                    body = stream.read(MAX_RESPONSE + 1)
                    if len(body) > MAX_RESPONSE:
                        raise ValueError("oversized public response")
                    return body.decode("utf-8")
            except HTTPError as error:
                error.close()
                if error.code == 429:
                    delay = backoff(error.headers.get("Retry-After"), attempt)
                elif error.code in (500, 502, 503, 504):
                    delay = 3 * 2**attempt
                else:
                    raise
            except (URLError, TimeoutError, ConnectionError, HTTPException):
                delay = 3 * 2**attempt
            self.next_request = time.monotonic() + delay
        raise RuntimeError("public request retry budget exhausted")


def listing_url(lang, category, number):
    base = f"{ORIGIN}{lang}/articles/{category}"
    return base + (f"?page={number}" if number > 1 else "")


def parse_listing(body, lang, category, number):
    states = re.findall(r'\sdata-page="([^"]+)"', body)
    if len(states) != 1:
        raise ValueError("missing or ambiguous Inertia state")
    state = json.loads(html.unescape(states[0]))
    props = state["props"]
    posts = props["articles"]
    total = posts["last_page"]
    if (
        props["locale"].lower() != lang
        or state["component"] != f"articles/{category}/IndexPage"
        or type(posts["current_page"]) is not int
        or posts["current_page"] != number
        or type(total) is not int
        or not 1 <= number <= total <= 1000
        or not isinstance(posts["data"], list)
    ):
        raise ValueError("inconsistent public listing")
    rows = []
    for post in posts["data"]:
        url = post["url"]
        path = index["article"].fullmatch(url)
        if not path:
            raise ValueError("invalid public article URL")
        # Some listings also promote articles whose canonical category differs.
        if path.group(1, 2) != (lang, category):
            continue
        tags = post.get("regions")
        if not isinstance(tags, list) or any(
            not isinstance(tag, dict)
            or not index["valid_region"](tag.get("value"), tag.get("label"))
            for tag in tags
        ):
            raise ValueError("missing or malformed publisher regions")
        regions = [[tag["value"], tag["label"]] for tag in tags]
        rows.append([url, post["title"], post["publishedAt"], regions])
    if not rows:
        raise ValueError("empty public listing")
    return {
        "url": listing_url(lang, category, number),
        "totalPages": total,
        "rows": rows,
    }


def parse_sitemap(body, lang):
    if "<!DOCTYPE" in body:
        raise ValueError("unexpected XML declaration")
    root = ET.fromstring(body)
    if root.tag not in (
        "urlset",
        "{http://www.sitemaps.org/schemas/sitemap/0.9}urlset",
    ) or not len(root):
        raise ValueError("invalid post sitemap")
    namespace = root.tag.removesuffix("urlset")
    rows = []
    for entry in root:
        if entry.tag != namespace + "url" or any(
            len(entry.findall(namespace + k)) != 1 for k in ("loc", "lastmod")
        ):
            raise ValueError("invalid post entry")
        url = entry.findtext(namespace + "loc")
        path = index["article"].fullmatch(url)
        if not path or path[1] != lang:
            raise ValueError("wrong sitemap destination")
        rows.append([url, entry.findtext(namespace + "lastmod")])
    return rows


def harvest():
    client = PublicReader()

    def page(lang, category, number):
        url = listing_url(lang, category, number)
        return parse_listing(client.read(url), lang, category, number)

    pages = []
    links = []
    for locale in LOCALES:
        lang = locale.lower()
        for category in CATEGORIES:
            print("Checking", locale, category, flush=True)
            first = page(lang, category, 1)
            pages.append(first)
            for number in range(2, first["totalPages"] + 1):
                record = page(lang, category, number)
                if record["totalPages"] != first["totalPages"]:
                    raise ValueError("listing changed during refresh")
                pages.append(record)
            print(locale, category, first["totalPages"], "pages checked", flush=True)
        url = f"{ORIGIN}{lang}/sitemap-post.xml"
        links.extend(parse_sitemap(client.read(url), lang))
    return pages, links, set()


def identities(locale, rows, checked):
    if not isinstance(rows, list) or not rows:
        raise ValueError("empty locale")
    result = {category: {} for category in CATEGORIES}
    seen = set()
    for row in rows:
        if (
            not isinstance(row, list)
            or len(row) != 5
            or not all(isinstance(v, str) for v in row)
        ):
            raise ValueError("invalid feed tuple")
        category, slug, title, published, group = row
        url = f"{ORIGIN}{locale.lower()}/articles/{category}/{slug}"
        cities = group.split(" ") if group else []
        when = date.fromisoformat(published)
        if (
            category not in result
            or not index["article"].fullmatch(url)
            or len(url) > 180
            or index["reserved_alias"](slug)
            or slug.lower() in seen
            or not title.strip()
            or title != title.strip()
            or len(title) > 310
            or re.search(r"[<>\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]", title)
            or when.isoformat() != published
            or when > checked
            or len(set(cities)) != len(cities)
            or any(qid not in index["cities"] for qid in cities)
        ):
            raise ValueError("invalid or duplicate feed identity")
        seen.add(slug.lower())
        result[category][url] = set(cities)
    return result


def baseline(snapshot, previous, checked):
    released = date.fromisoformat(snapshot["checkedOn"])
    if checked < released:
        raise ValueError("check predates reviewed snapshot")
    prior = {}
    reviewed = {}
    generation = None
    for locale in LOCALES:
        reviewed[locale] = identities(locale, snapshot["languages"][locale], released)
        if previous is None:
            prior[locale] = reviewed[locale]
            continue
        feed = json.loads((previous / "archive" / f"{locale}.json").read_bytes())
        stamp = date.fromisoformat(feed["checkedOn"])
        if (
            set(feed) != {"version", "locale", "checkedOn", "rows"}
            or type(feed["version"]) is not int
            or feed["version"] != 1
            or feed["locale"] != locale
            or stamp.isoformat() != feed["checkedOn"]
            or not released <= stamp <= checked
            or (generation is not None and generation != stamp)
        ):
            raise ValueError("invalid or inconsistent previous generation")
        generation = stamp
        prior[locale] = identities(locale, feed["rows"], stamp)
    return prior, reviewed


def validate_refresh(prior, reviewed, rows, links, excluded, checked):
    sitemap = {url for url, _ in links}
    for locale in LOCALES:
        current = identities(locale, rows[locale], checked)
        for category, old in prior[locale].items():
            new = current[category]
            removed = old.keys() - new.keys()
            # Never interpret a parsing, language or duplication failure as withdrawal.
            if any(url.lower() not in excluded for url in removed & sitemap):
                raise ValueError(
                    f"{locale} {category}: lost confirmed links still in sitemap"
                )
            # Replacements can hide cumulative losses over several successful weeks.
            # Match feed.server.ts against both the prior feed and the bundled IDs.
            original = reviewed[locale][category]
            minimum = len(original)
            if (
                not old
                or not new
                or len(removed) * 20 > len(old)
                or len(original.keys() - new.keys()) * 20 > minimum
                or min(len(old), len(new)) * 100 < minimum * 95
            ):
                raise ValueError(f"{locale} {category}: coverage drop requires review")
            # Compare the same surviving article/QID pairs. New articles cannot
            # mask disappearing tags and legitimate withdrawals do not count.
            for reference in (old, original):
                common = reference.keys() & new.keys()
                expected = sum(len(reference[url]) for url in common)
                retained = sum(len(reference[url] & new[url]) for url in common)
                if retained * 100 < expected * 80:
                    raise ValueError(
                        f"{locale} {category}: city association loss requires review"
                    )
            if removed:
                print(locale, category, len(removed), "withdrawals")


def generate(source, out, previous, checked, snapshot):
    if out.exists() or out.is_symlink():
        raise FileExistsError("output directory must be new")
    prior, reviewed = baseline(snapshot, previous, checked)
    # Freeze the live publication boundary before the first request. Approved
    # offline exports have a check date but no trustworthy time of day.
    live_at = time.time() if source is None else None
    pages, links, requested = index["read_package"](source) if source else harvest()
    excluded = index["persistent_holds"](requested)
    # A pilot can only continue under its reviewed destination identity.
    # Reinstatement requires a reviewed change to the data branch.
    for locale in LOCALES:
        for category, known in prior[locale].items():
            for slug in PILOTS:
                url = f"{ORIGIN}{locale.lower()}/articles/{category}/{slug}"
                if url not in known:
                    excluded.add(url)
    rows, counts = index["build_index"](
        pages, links, excluded, checked, live_at=live_at
    )
    if counts["repeated"]:
        raise ValueError("overlapping listing pages")
    validate_refresh(prior, reviewed, rows, links, excluded, checked)
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage = Path(tmp) / "feed"
        (stage / "archive").mkdir(parents=True)
        for locale in LOCALES:
            record = {
                "version": 1,
                "locale": locale,
                "checkedOn": checked.isoformat(),
                "rows": rows[locale],
            }
            data = json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n"
            (stage / "archive" / f"{locale}.json").write_bytes(data.encode("utf8"))
        (stage / "vercel.json").write_bytes((json.dumps(VERCEL) + "\n").encode())
        stage.rename(out)
    print(sum(map(len, rows.values())), "localized links", dict(counts))


def main():
    parser = ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--source", type=Path, help="Approved offline package directory")
    mode.add_argument(
        "--live", action="store_true", help="Read public listings and post sitemaps"
    )
    parser.add_argument(
        "--as-of", type=date.fromisoformat, help="Actual offline source check date"
    )
    parser.add_argument(
        "--previous", type=Path, help="Prior feed root containing archive/"
    )
    parser.add_argument("--out", type=Path, required=True, help="New local feed root")
    args = parser.parse_args()
    today = datetime.now(index["hk"]).date()
    if args.live and (not args.previous or args.as_of):
        parser.error("--live requires --previous and uses today's date")
    if args.source and (not args.as_of or args.as_of > today):
        parser.error("--source requires a non-future --as-of")
    snapshot = json.loads(
        (ROOT / "apps/journeys/lib/editorial/archive-data.json").read_bytes()
    )
    # Avoid echoing remote payloads, exception text or workflow commands in CI.
    if args.live:
        try:
            generate(None, args.out, args.previous, today, snapshot)
        except (
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
            OSError,
            HTTPException,
            ET.ParseError,
            RuntimeError,
        ) as exc:
            raise SystemExit(
                f"Public editorial refresh rejected ({type(exc).__name__})"
            ) from None
    else:
        generate(args.source, args.out, args.previous, args.as_of, snapshot)


if __name__ == "__main__":
    main()
