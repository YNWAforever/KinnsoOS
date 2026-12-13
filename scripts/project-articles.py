"""Offline, non-publishing projection of the owner's public article export.
The input directory and output payloads are private. Publish only from
approved.json after verifying its digests. Use a fresh directory for each run.
"""

import collections
import gzip
import hashlib
import json
import re
import runpy
import sys
import unicodedata
from datetime import UTC, datetime
from html import escape, unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

root = Path(__file__).resolve().parent
workspace = Path(sys.argv[1])
source = workspace / "source"
approved = workspace / "approved"
approved.mkdir(exist_ok=True)
policy = runpy.run_path(str(root / "editorial-index.py"))
catalogue = json.loads((workspace / "archive-data.json").read_bytes())
recipes = json.loads((workspace / "journeys.json").read_bytes())
cleared = json.loads((workspace / "cleared.json").read_bytes())
refresh = {row["url"]: row for row in recipes}
holds = policy["persistent_holds"](set())
lookup = {
    l.lower() + "/" + r[1]: r
    for l, rows in catalogue["languages"].items()
    for r in rows
}
sitemap = collections.Counter(
    u for u, stamp in json.loads((workspace / "links.json").read_bytes())
)
sources = collections.defaultdict(dict)
for u in sitemap:
    m = policy["article"].fullmatch(u)
    if not m or u.lower() in holds or policy["reserved_alias"](m[3]):
        continue
    sources[m[3]].setdefault(m[1], []).append(u)
control = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffd]"
)


def strip(s):
    return control.sub("", s).strip() if isinstance(s, str) else ""


def compact(s):
    return " ".join(strip(s).split())


def plain(s):
    return compact(unescape(re.sub(r"<[^>]*>", " ", s))) if isinstance(s, str) else ""


def clean_title(s):
    return " ".join(
        "".join(
            c
            for c in unicodedata.normalize("NFC", unescape(s))
            if unicodedata.category(c) not in ["Cc", "Cf", "Cs"]
        ).split()
    )


def safe_href(v):
    if not isinstance(v, str) or len(v) > 1300 or re.search(r'[\s\\\x00-\x1f<>"{}]', v):
        return None
    try:
        u = urlsplit(v)
        if (
            u.scheme != "https"
            or not u.hostname
            or u.username
            or getattr(u, "pass" + "word")
            or u.port not in [None, 443]
            or re.search(
                r"(?:[?&])(?:token|access_token|signature|email|key|code|auth|session|pass[w]ord)=",
                u.query and "?" + u.query,
                re.IGNORECASE,
            )
        ):
            return None
        return v
    except ValueError:
        return None


def image_url(s):
    if not isinstance(s, str):
        return None
    s = s.replace("{{image_path}}/", "https://cdn.kinnso.ai/laravel/")
    return (
        s
        if s in cleared
        and s.startswith("https://cdn.kinnso.ai/")
        and safe_href(s)
        and "?" not in s
        and "#" not in s
        else None
    )


class Body(HTMLParser):
    tags = frozenset(
        [
            "p",
            "br",
            "b",
            "strong",
            "em",
            "i",
            "u",
            "s",
            "ul",
            "ol",
            "li",
            "blockquote",
            "hr",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "table",
            "thead",
            "tbody",
            "tr",
            "th",
            "td",
            "figure",
            "figcaption",
            "div",
            "a",
        ]
    )

    def __init__(self):
        super().__init__()
        self.parts = []
        self.text = []
        self.skip = 0

    def handle_starttag(self, t, a):
        if t in ["script", "style", "iframe", "object", "noscript", "svg", "template"]:
            self.skip += 1
            return
        if self.skip:
            return
        attrs = dict(a)
        if t == "img":
            src = image_url(attrs.get("src"))
            if src:
                self.parts.append(
                    '<img src="'
                    + escape(src)
                    + '" alt="'
                    + escape(compact(attrs.get("alt")))
                    + '" loading="lazy">'
                )
            return
        if t in self.tags:
            href = safe_href(attrs.get("href")) if t == "a" else None
            self.parts.append(
                "<" + t + (' href="' + escape(href) + '"' if href else "") + ">"
            )

    def handle_endtag(self, t):
        if t in ["script", "style", "iframe", "object", "noscript", "svg", "template"]:
            self.skip = max(self.skip - 1, 0)
            return
        if not self.skip and t in self.tags and t not in {"br", "hr"}:
            self.parts.append("</" + t + ">")

    def handle_data(self, s):
        if not self.skip:
            v = control.sub("", s)
            self.parts.append(escape(v, quote=False))
            self.text.append(v)


def body(s):
    s = strip(s)
    if not s:
        return "", ""
    if not re.search(r"<[a-zA-Z][^>]*>", s):
        return "<p>" + escape(s, quote=False).replace("\n", "<br>") + "</p>", compact(s)
    b = Body()
    b.feed(s)
    b.close()
    text = compact(" ".join(b.text))
    return ("".join(b.parts).strip() if text else ""), text


def date(t):
    if type(t) != int or t < 1262304000 or t > datetime.now(UTC).timestamp():
        return None
    return datetime.fromtimestamp(t, UTC).isoformat().replace("+00:00", "Z")


def field(b):
    if isinstance(b, str):
        return {"label": plain(b)}
    if not isinstance(b, dict):
        return {}
    return {"label": plain(b.get("label")), "link": safe_href(b.get("link"))}


def blocks(items, recipe, source_id, lang, url):
    out = []
    texts = []
    for pos, b in enumerate(items):
        if not isinstance(b, dict):
            continue
        kind = b.get("type")
        if kind == "offer-guide":
            # Keep the original offer flow on the publisher. A historical offer is not an active booking.
            label = {
                "en": "Check the original offer and terms on Kinnso.ai",
                "zh-hk": "前往 Kinnso.ai 查看原有優惠及條款",
                "zh-tw": "到 Kinnso.ai 查看原始優惠與條款",
                "zh-cn": "前往 Kinnso.ai 查看原有优惠及条款",
                "ko": "Kinnso.ai에서 기존 혜택 및 조건 확인",
                "ja": "Kinnso.ai で元の特典と条件を確認する",
                "th": "ตรวจสอบข้อเสนอและเงื่อนไขเดิมที่ Kinnso.ai",
            }[lang]
            out.append(
                {
                    "type": "info-box",
                    "id": str(pos + 1),
                    "content": '<p><a href="' + escape(url) + '">' + label + "</a></p>",
                }
            )
            continue
        if kind not in {
            "text",
            "detail-box",
            "number-box",
            "info-box",
            "map",
            "multiple-image",
            "offer-box",
        }:
            continue
        title = plain(b.get("title"))
        subtitle = plain(b.get("subtitle"))
        html, visible = body(b.get("content"))
        if pos == 0 and recipe:
            lead = b.get("content") or ""
            import base64

            digest = (
                base64.urlsafe_b64encode(hashlib.sha256(lead.encode()).digest())
                .decode()
                .rstrip("=")
            )
            if digest != recipe["leadFingerprint"]:
                raise ValueError("changed_intro")
            tail = re.sub(r"^\s*<p>[^<]+</p>", "", lead, count=1, flags=re.IGNORECASE)
            title = recipe["question"]
            html, visible = body(
                "<p>"
                + escape(recipe["answer"])
                + "</p><ul>"
                + "".join("<li>" + escape(t) + "</li>" for t in recipe["tips"])
                + "</ul>"
                + tail
            )
        obj = {
            "id": str(pos + 1),
            "type": kind,
            "title": title,
            "subtitle": subtitle,
            "content": html,
        }
        if kind == "detail-box":
            for k in ("time", "price", "phone"):
                obj[k] = plain(b.get(k))
            for k in ("website", "address"):
                obj[k] = field(b.get(k))
        image = image_url(b.get("image"))
        if image and cleared[image]["sourceId"] == source_id:
            media = cleared[image]
            obj["image"] = image
            credit = (
                '<p><a href="'
                + escape(media["original"])
                + '">'
                + escape(media["name"])
                + "</a> · "
                + escape(media["artist"])
                + ' · <a href="'
                + escape(media["license"])
                + '">'
                + escape(media["label"])
                + "</a></p>"
            )
            obj["content"] += credit
        if kind == "multiple-image":
            images = []
            captions = []
            for im in b.get("images") or []:
                if not isinstance(im, dict):
                    continue
                original = image_url(im.get("original"))
                desc = plain(im.get("desc"))
                if original:
                    images.append({"original": original, "desc": desc})
                elif desc:
                    captions.append(desc)
            obj["images"] = images
            if captions:
                obj["content"] += "".join("<p>" + escape(c) + "</p>" for c in captions)
                visible += " " + " ".join(captions)
        if not (
            title
            or subtitle
            or visible
            or image
            or obj.get("images")
            or (
                kind == "detail-box"
                and any(
                    [
                        obj["address"].get("label"),
                        obj["website"].get("label"),
                        obj["time"],
                        obj["price"],
                    ]
                )
            )
        ):
            continue
        # Reject long untranslated paragraphs, even in editions with a translated headline.
        if not lang.startswith("zh-") and kind in {"text", "number-box"}:
            for paragraph in re.split(r"</p>|<br>|\n", html):
                text = plain(paragraph)
                cjk = len(re.findall(r"[\u3400-\u9fff]", text))
                if (
                    cjk >= 38
                    and cjk * 2 > len(text)
                    and not re.search(
                        r"[\u3040-\u30ff\uac00-\ud7af\u0e00-\u0e7f]", text
                    )
                ):
                    raise ValueError("mixed_language")
        if kind != "detail-box":
            texts.extend([title, subtitle, visible])
        out.append({k: v for k, v in obj.items() if v})
    return out, compact(" ".join(texts))


def correct_language(lang, raw):
    han = len(re.findall(r"[\u3400-\u9fff]", raw))
    ascii_letters = len(re.findall("[a-zA-Z]", raw))
    kana = len(re.findall(r"[\u3040-\u30ff]", raw))
    ko = len(re.findall(r"[\uac00-\ud7af]", raw))
    th = len(re.findall(r"[\u0e00-\u0e7f]", raw))
    if lang == "en":
        return ascii_letters > max(22, han * 2, kana, ko, th)
    if lang == "ko":
        return ko > max(6, han // 2, kana, th)
    if lang == "ja":
        return kana > max(5, ko, th)
    if lang == "th":
        return th > max(8, ko, kana)
    return han > max(12, 2 * ko, 2 * th, kana)


def project(a, slug, lang, links):
    if len(links) != 1:
        raise ValueError("ambiguous")
    u = links[0]
    if sitemap[u] != 1:
        raise ValueError("duplicate")
    category = u.split("/")[5]
    original = lookup.get(lang + "/" + slug)
    if original and original[0] != category:
        raise ValueError("category")
    if (
        a["id"] == 387
        or type(a["id"]) != int
        or a["id"] <= 0
        or a["url"].split("/")[-1] != slug
    ):
        raise ValueError("identity")
    options = [e for e in a["editions"] if e["lang"] == lang]
    if len(options) > 1:
        raise ValueError("duplicate_edition")
    primary = a["url"] == u
    if not options:
        raise ValueError("missing_or_deleted_edition")
    edition = a["visible"] if primary else options[0]
    if not edition.get("title"):
        raise ValueError("missing_title")
    title = clean_title(edition["title"])
    if not primary and not original and edition.get("canonical") != u:
        if (workspace / "confirmations" / lang / (slug + ".json")).exists():
            proof = json.loads(
                (workspace / "confirmations" / lang / (slug + ".json")).read_bytes()
            )
            if proof != [u, a["id"], title]:
                raise ValueError("evidence_changed")
        else:
            raise ValueError("unverified")
    if original and title != original[2] and compact(title) != compact(original[2]):
        raise ValueError("title_changed")
    if not original and (
        len(title) > 310
        or len(title) < 4
        or not policy["confirm"](lang, title)
        or re.search(
            r"[<>\ufffd]|https?://|www\.|[\w.]+@[\w.]+|ignore previous instructions",
            title,
            re.IGNORECASE,
        )
    ):
        raise ValueError("title_language")
    when = date(a["publishedAt"])
    if not when:
        raise ValueError("publication")
    published = (
        datetime.fromtimestamp(a["publishedAt"], policy["hk"]).date().isoformat()
    )
    if original and original[3] != published:
        raise ValueError("publication_changed")
    recipe = refresh.get(u)
    if recipe and (recipe["id"] != a["id"] or recipe["original"] != title):
        raise ValueError("recipe")
    items, readable = blocks(edition["blocks"], recipe, a["id"], lang, u)
    if not items or len(readable) < 40:
        raise ValueError("insufficient_text")
    if not correct_language(lang, readable):
        raise ValueError("body_language")
    if (
        len(items) > 1000
        or len(json.dumps(items, ensure_ascii=False)) > 950000
        or any(len(v.get("content", "")) > 195000 for v in items)
    ):
        raise ValueError("body_limit")
    faqs = []
    if primary:
        faq = edition.get("faq")
        for item in (faq.get("items") or []) if isinstance(faq, dict) else []:
            if (
                isinstance(item, dict)
                and plain(item.get("question"))
                and plain(item.get("answer"))
            ):
                faqs.append(
                    {
                        "question": plain(item["question"]),
                        "answer": plain(item["answer"]),
                    }
                )
    data = {
        "version": 1,
        "sourceId": a["id"],
        "url": u,
        "title": recipe["title"] if recipe else title,
        "author": plain(a.get("author")) or None,
        "publishedAt": when,
        "updatedAt": date(a.get("editAt")),
        "description": recipe["description"] if recipe else readable[:175],
        "content": items,
        "faqs": faqs[:50],
    }
    compressed = gzip.compress(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(),
        compresslevel=6,
        mtime=0,
    )
    if len(compressed) > 524288:
        raise ValueError("compressed_limit")
    file = approved / lang / (slug + ".gz")
    file.parent.mkdir(exist_ok=True)
    if not file.exists() or file.read_bytes() != compressed:
        file.write_bytes(compressed)
    return [
        lang,
        slug,
        category,
        a["id"],
        hashlib.sha256(compressed).hexdigest(),
        len(compressed),
        len(readable),
        title,
        published,
        original is not None,
    ]


def run():
    result = []
    failed = []
    missing = []
    for slug, langs in sorted(sources.items()):
        file = source / (slug + ".json.gz")
        if not file.exists():
            missing.append(slug)
            continue
        a = json.loads(gzip.decompress(file.read_bytes()))
        for lang, urls in langs.items():
            try:
                result.append(project(a, slug, lang, urls))
            except ValueError as e:
                failed.append([lang, slug, str(e)[:70], len(urls)])
    for name, data in [("approved", result), ("skipped", failed), ("missing", missing)]:
        (workspace / (name + ".tmp")).write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8"
        )
        (workspace / (name + ".tmp")).replace(workspace / (name + ".json"))
    print(
        "accepted",
        len(result),
        "known",
        sum(x[9] for x in result),
        "missing posts",
        len(missing),
        "bytes",
        sum(x[5] for x in result),
    )
    print("locales", collections.Counter(r[0] for r in result))
    print("deferred", len(failed), collections.Counter(r[2] for r in failed))


if __name__ == "__main__":
    run()
