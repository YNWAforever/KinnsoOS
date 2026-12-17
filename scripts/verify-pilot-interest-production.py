"""Bounded, read-only checks for the dormant voluntary pilot-interest boundary."""
import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


PRODUCTION_ORIGIN = 'https://kinnso-os.vercel.app'
STATES = ('preprovisioned', 'disabled')
PUBLIC_PAGES = ('/en/pilot-interest', '/zh-HK/pilot-interest')
HOMEPAGES = ('/en', '/zh-HK')
API_PATHS = (
    ('GET', '/api/pilot-interest'),
    ('POST', '/api/pilot-interest'),
    ('GET', '/api/ops/pilot-interest'),
)
SITEMAP_PATH = '/sitemap.xml'
TIMEOUT_SECONDS = 15
RESPONSE_LIMIT = 4 * 1024 * 1024
LOOPBACK_ORIGIN = re.compile(r'http://127\.0\.0\.1:([1-9][0-9]{0,4})\Z')
TOKEN_PUNCTUATION = frozenset("!#$%&'*+-.^_`|~")
JOIN_PROBE = json.dumps({
    'action': 'join',
    'expectedRevision': 0,
    'language': 'en',
    'noticeVersion': 'boundary-probe',
    'noticeDigest': '0' * 64,
}).encode('utf-8')


class CheckFailed(Exception):
    pass


class ArgumentParsingFailed(Exception):
    pass


class QuietArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise ArgumentParsingFailed()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class AnchorParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.hrefs = []

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            self.hrefs.extend(value or '' for key, value in attrs if key == 'href')


def require(condition, message):
    if not condition:
        raise CheckFailed(message)


def is_http_token(value):
    return bool(value) and all(
        character.isascii() and (character.isalnum() or character in TOKEN_PUNCTUATION)
        for character in value
    )


def origin(value):
    try:
        parsed = urlsplit(value)
        port = parsed.port
        hostname = parsed.hostname
        username = parsed.username
        password = parsed.password
    except (TypeError, ValueError):
        raise CheckFailed('Malformed URL target') from None
    scheme = parsed.scheme.lower()
    require(scheme in ('http', 'https') and bool(hostname), 'Malformed URL target')
    require(username is None and password is None, 'URL credentials are forbidden')
    if port is None:
        port = 443 if scheme == 'https' else 80
    return scheme, hostname.lower(), port


def target_origin(args):
    raw = getattr(args, 'base_url', '')
    require(isinstance(raw, str) and bool(raw), 'Unapproved target')
    require(all(0x21 <= ord(character) <= 0x7e for character in raw), 'Unapproved target')
    try:
        parsed = urlsplit(raw)
        port = parsed.port
        hostname = parsed.hostname
        username = parsed.username
        password = parsed.password
    except (TypeError, ValueError):
        raise CheckFailed('Unapproved target') from None
    require(username is None and password is None, 'URL credentials are forbidden')
    loopback_match = LOOPBACK_ORIGIN.fullmatch(raw)
    loopback = (
        bool(getattr(args, 'allow_loopback', False))
        and loopback_match is not None
        and hostname == '127.0.0.1'
        and port == int(loopback_match.group(1))
        and 1024 < port <= 65535
    )
    require(
        (raw == PRODUCTION_ORIGIN or loopback)
        and parsed.path == ''
        and not parsed.query
        and not parsed.fragment,
        'Unapproved target',
    )
    return raw


def header_values(headers, name):
    wanted = name.lower()
    return [str(value) for key, value in headers.items() if str(key).lower() == wanted]


def standalone_cache_directives(headers):
    directives = set()
    for value in header_values(headers, 'cache-control'):
        for item in value.split(','):
            name = item.strip().split('=', 1)[0].strip(' \t').lower()
            if is_http_token(name):
                directives.add(name)
    return directives


def media_type(headers):
    values = header_values(headers, 'content-type')
    require(len(values) == 1, 'Response content type is invalid')
    essence = values[0].split(';', 1)[0].strip().lower()
    type_part, separator, subtype_part = essence.partition('/')
    require(
        bool(separator) and is_http_token(type_part) and is_http_token(subtype_part),
        'Response content type is invalid',
    )
    return essence


def response_json(headers, body):
    require(media_type(headers) == 'application/json', 'API response is not JSON')
    try:
        data = json.loads(body.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise CheckFailed('API response JSON is invalid') from None
    require(isinstance(data, dict), 'API response JSON is invalid')
    return data


def decode_html(headers, body):
    require(media_type(headers) == 'text/html', 'Homepage is unavailable')
    try:
        return body.decode('utf-8-sig', errors='strict')
    except UnicodeDecodeError:
        raise CheckFailed('Homepage encoding is invalid') from None


def has_interest_segment(path):
    return 'pilot-interest' in [part.lower() for part in path.split('/') if part]


def verify(args, report):
    require(getattr(args, 'state', None) in STATES, 'State must be preprovisioned or disabled')
    base = target_origin(args)
    expected_origin = origin(base)
    opener = build_opener(NoRedirect(), ProxyHandler({}))
    checks = report.setdefault('checks', [])

    def fetch_url(url, method='GET', headers=None, data=None):
        require(origin(url) == expected_origin, 'Cross-origin request is forbidden')
        request_headers = {
            'User-Agent': 'KinnsoOS-pilot-interest-boundary-check/1',
            'Cache-Control': 'no-cache',
        }
        request_headers.update(headers or {})
        request = Request(url, data=data, headers=request_headers, method=method)
        try:
            response = opener.open(request, timeout=TIMEOUT_SECONDS)
        except HTTPError as error:
            response = error
        except (URLError, TimeoutError, OSError, HTTPException):
            raise CheckFailed(f'{method} transport failed') from None
        with response:
            response_headers = response.headers
            require(
                not response_headers.defects
                and all(
                    is_http_token(key) and '\r' not in value and '\n' not in value
                    for key, value in response_headers.raw_items()
                ),
                'Malformed response headers',
            )
            status = response.code
            try:
                body = response.read(RESPONSE_LIMIT + 1)
            except (TimeoutError, OSError, HTTPException):
                raise CheckFailed(f'{method} transport failed') from None
            require(len(body) <= RESPONSE_LIMIT, f'{method} response exceeds size bound')
            return status, response_headers, body

    for path in PUBLIC_PAGES:
        status, headers, _ = fetch_url(urljoin(base + '/', path))
        require(status == 404, 'Dormant pilot-interest page is not unavailable')
        require(not header_values(headers, 'set-cookie'), 'Dormant page issued a cookie')
        checks.append({'check': 'dormant-public-page', 'path': path, 'status': 404, 'result': 'PASS'})

    for path in HOMEPAGES:
        status, headers, body = fetch_url(urljoin(base + '/', path))
        require(status == 200, 'Homepage is unavailable')
        text = decode_html(headers, body)
        parser = AnchorParser()
        try:
            parser.feed(text)
            parser.close()
        except (AssertionError, ValueError):
            raise CheckFailed('Malformed homepage HTML') from None
        for href in parser.hrefs:
            target = urlsplit(urljoin(base + path, href.strip()))
            require(not has_interest_segment(target.path), 'Homepage links to pilot interest')
        checks.append({'check': 'homepage-no-interest-link', 'path': path, 'status': 200, 'result': 'PASS'})

    status, headers, body = fetch_url(urljoin(base + '/', SITEMAP_PATH))
    require(status == 200, 'Sitemap is unavailable')
    require(media_type(headers) in ('application/xml', 'text/xml'), 'Sitemap content type is invalid')
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        raise CheckFailed('Sitemap XML is invalid') from None
    locations = [element.text.strip() for element in root.iter() if element.tag.rsplit('}', 1)[-1] == 'loc' and element.text]
    require(bool(locations), 'Sitemap has no locations')
    for location in locations:
        require(not has_interest_segment(urlsplit(location).path), 'Sitemap includes pilot interest')
    checks.append({'check': 'sitemap-excludes-interest', 'path': SITEMAP_PATH, 'status': 200, 'result': 'PASS'})

    expected_status = 404 if args.state == 'preprovisioned' else 401
    for method, path in API_PATHS:
        data = None
        headers = {'Accept': 'application/json'}
        if method == 'POST':
            data = JOIN_PROBE
            headers.update({'Content-Type': 'application/json', 'Origin': base})
        status, response_headers, body = fetch_url(
            urljoin(base + '/', path), method=method, headers=headers, data=data,
        )
        require(status == expected_status, 'Signed-out interest API status mismatch')
        require(not header_values(response_headers, 'set-cookie'), 'Signed-out interest API issued a cookie')
        if args.state == 'disabled':
            require(
                {'private', 'no-store'} <= standalone_cache_directives(response_headers),
                'Interest API cache fence is missing',
            )
            payload = response_json(response_headers, body)
            require(
                payload.get('ok') is False and payload.get('code') == 'AUTH_REQUIRED',
                'Signed-out interest API response is invalid',
            )
        checks.append({
            'check': 'signed-out-interest-denial',
            'method': method,
            'path': path,
            'status': status,
            'result': 'PASS',
        })


def initial_report(state):
    return {
        'status': 'FAIL',
        'state': state,
        'observedAt': datetime.now(timezone.utc).isoformat(),
        'scope': 'read-only signed-out voluntary pilot-interest dormant boundary',
        'checks': [],
    }


def main():
    parser = QuietArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--base-url', default=PRODUCTION_ORIGIN)
    parser.add_argument('--state', required=True)
    parser.add_argument('--allow-loopback', action='store_true')
    try:
        args = parser.parse_args()
    except ArgumentParsingFailed:
        report = initial_report('INVALID')
        report['failure'] = 'Invalid command-line arguments'
        print(json.dumps(report, indent=2))
        return 1
    report = initial_report(args.state if args.state in STATES else 'INVALID')
    try:
        verify(args, report)
        report['status'] = 'PASS'
    except CheckFailed as error:
        report['failure'] = str(error)
    except Exception:
        report['failure'] = 'Invalid response or target'
    print(json.dumps(report, indent=2))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    sys.exit(main())
