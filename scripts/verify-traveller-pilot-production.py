"""Bounded, credential-free checks for the traveller pilot production boundary."""
import argparse
import json
import sys
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, unquote, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


PRODUCTION_ORIGIN = 'https://kinnso-os.vercel.app'
STATES = ('closed', 'pilot')
PUBLIC_PAGES = (
    '/en/places/cities/q8646',
    '/zh-HK/places/cities/q8646',
    '/en/places/cities/q334',
    '/zh-HK/places/cities/q334',
    '/en/places/q2900726',
    '/zh-HK/places/q2900726',
    '/en/places/q17750009',
    '/zh-HK/places/q17750009',
)
SHELF_PATH = (
    '/api/public-guides/matched?destinationId='
    '00000000-0000-4000-8000-000000000001&cityId=Q8646'
)
CONSENT_PATH = '/api/telemetry/consent'
CONTEXTUAL_PATHS = frozenset(('/en/workroom/plan', '/zh-HK/workroom/plan'))
REDIRECT_STATUSES = frozenset((301, 302, 303, 307, 308))
TIMEOUT_SECONDS = 15
RESPONSE_LIMIT = 4 * 1024 * 1024
REDIRECT_LIMIT = 4


class CheckFailed(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class AnchorParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hrefs = []

    def handle_starttag(self, tag, attrs):
        if tag.lower() != 'a':
            return
        for key, value in attrs:
            if key.lower() == 'href' and value is not None:
                self.hrefs.append(value)


def require(condition, message):
    if not condition:
        raise CheckFailed(message)


def origin(value):
    try:
        parsed = urlsplit(value)
        port = parsed.port
        hostname = parsed.hostname
        username = parsed.username
        secret = parsed.password
    except (TypeError, ValueError):
        raise CheckFailed('Malformed URL target') from None
    scheme = parsed.scheme.lower()
    require(scheme in ('http', 'https') and bool(hostname), 'Malformed URL target')
    require(username is None and secret is None, 'URL credentials are forbidden')
    if port is None:
        port = 443 if scheme == 'https' else 80
    return scheme, hostname.lower(), port


def target_origin(args):
    raw = getattr(args, 'base_url', '')
    require(isinstance(raw, str) and bool(raw), 'Unapproved target')
    require(raw == raw.strip() and not any(character in raw for character in '?#'), 'Unapproved target')
    trimmed = raw[:-1] if raw.endswith('/') else raw
    require(not trimmed.endswith('/'), 'Unapproved target')
    try:
        parsed = urlsplit(trimmed)
        port = parsed.port
    except ValueError:
        raise CheckFailed('Unapproved target') from None
    require(parsed.username is None and parsed.password is None, 'URL credentials are forbidden')
    production = trimmed == PRODUCTION_ORIGIN
    loopback = (
        bool(getattr(args, 'allow_loopback', False))
        and parsed.scheme == 'http'
        and parsed.hostname == '127.0.0.1'
        and port is not None
        and 1024 < port <= 65535
    )
    require(
        (production or loopback)
        and parsed.path == ''
        and not parsed.query
        and not parsed.fragment,
        'Unapproved target',
    )
    return PRODUCTION_ORIGIN if production else f'http://127.0.0.1:{port}'


def header_values(headers, name):
    wanted = name.lower()
    values = []
    for key, value in headers.items():
        if str(key).lower() == wanted:
            values.append(str(value))
    return values


def comma_tokens(headers, name):
    tokens = set()
    for value in header_values(headers, name):
        for part in value.split(','):
            token = part.strip().lower()
            if token:
                tokens.add(token)
    return tokens


def response_json(headers, body, message):
    content_type = ' '.join(header_values(headers, 'content-type')).lower()
    require('application/json' in content_type, message)
    try:
        data = json.loads(body.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise CheckFailed(message) from None
    require(isinstance(data, dict), message)
    return data


def contextual_anchor(href, page_url, expected_origin):
    try:
        resolved = urljoin(page_url, href.strip().replace('\\', '/'))
        parsed = urlsplit(resolved)
        port = parsed.port
        hostname = parsed.hostname
        username = parsed.username
        secret = parsed.password
    except (TypeError, ValueError):
        raise CheckFailed('Malformed anchor target') from None
    if parsed.scheme.lower() not in ('http', 'https'):
        return False
    require(username is None and secret is None, 'URL credentials are forbidden')
    require(bool(hostname), 'Malformed anchor target')
    scheme = parsed.scheme.lower()
    if port is None:
        port = 443 if scheme == 'https' else 80
    if (scheme, hostname.lower(), port) != expected_origin:
        return False
    path = parsed.path.rstrip('/') or '/'
    if path not in CONTEXTUAL_PATHS and unquote(path) not in CONTEXTUAL_PATHS:
        return False
    return 'planSource' in parse_qs(parsed.query, keep_blank_values=True)


def verify(args, report):
    require(getattr(args, 'state', None) in STATES, 'State must be closed or pilot')
    base = target_origin(args)
    expected_origin = origin(base)
    opener = build_opener(NoRedirect(), ProxyHandler({}))
    checks = report.setdefault('checks', [])

    def fetch_url(url, method='GET', headers=None, data=None):
        require(origin(url) == expected_origin, 'Cross-origin request is forbidden')
        request_headers = {
            'User-Agent': 'KinnsoOS-traveller-pilot-boundary-check/1',
            'Cache-Control': 'no-cache',
        }
        request_headers.update(headers or {})
        request = Request(url, data=data, headers=request_headers, method=method)
        try:
            response = opener.open(request, timeout=TIMEOUT_SECONDS)
        except HTTPError as error:
            response = error
        except ValueError:
            raise CheckFailed('Malformed URL target') from None
        except (URLError, TimeoutError, OSError, HTTPException):
            raise CheckFailed(f'{method} transport failed') from None
        with response:
            try:
                body = response.read(RESPONSE_LIMIT + 1)
            except (TimeoutError, OSError, HTTPException):
                raise CheckFailed(f'{method} transport failed') from None
            require(len(body) <= RESPONSE_LIMIT, f'{method} response exceeds size bound')
            return response.code, response.headers, body

    def public_page(path):
        current_url = urljoin(base + '/', path)
        for _ in range(REDIRECT_LIMIT + 1):
            status, headers, body = fetch_url(current_url)
            if status in REDIRECT_STATUSES:
                locations = header_values(headers, 'location')
                require(len(locations) == 1 and bool(locations[0].strip()), 'Page redirect has no destination')
                try:
                    next_url = urljoin(current_url, locations[0].strip().replace('\\', '/'))
                    next_origin = origin(next_url)
                except (TypeError, ValueError, CheckFailed):
                    raise CheckFailed('Malformed page redirect') from None
                require(next_origin == expected_origin, 'Foreign page redirect')
                redirected = urlsplit(next_url)
                redirected_path = redirected.path.rstrip('/') or '/'
                try:
                    redirected_path = unquote(redirected_path)
                except ValueError:
                    raise CheckFailed('Malformed page redirect') from None
                require(
                    redirected_path not in CONTEXTUAL_PATHS
                    or 'planSource' not in parse_qs(redirected.query, keep_blank_values=True),
                    'Contextual pilot link exposed on public page',
                )
                current_url = next_url
                continue
            content_type = ' '.join(header_values(headers, 'content-type')).lower()
            require(status == 200 and 'text/html' in content_type, 'Public page is unavailable')
            text = body.decode('utf-8', errors='replace')
            parser = AnchorParser()
            try:
                parser.feed(text)
                parser.close()
            except (AssertionError, ValueError):
                raise CheckFailed('Malformed public page HTML') from None
            for href in parser.hrefs:
                require(
                    not contextual_anchor(href, current_url, expected_origin),
                    'Contextual pilot link exposed on public page',
                )
            checks.append({
                'check': 'public-page-boundary',
                'path': path,
                'status': 200,
                'result': 'PASS',
            })
            return
        raise CheckFailed('Page redirect limit exceeded')

    for page in PUBLIC_PAGES:
        public_page(page)

    expected_shelf_status = 403 if args.state == 'closed' else 401
    expected_shelf_code = 'FORBIDDEN' if args.state == 'closed' else 'AUTH_REQUIRED'
    status, headers, body = fetch_url(urljoin(base + '/', SHELF_PATH))
    require(status == expected_shelf_status, 'Signed-out guide shelf status mismatch')
    require({'private', 'no-store'} <= comma_tokens(headers, 'cache-control'), 'Guide shelf cache fence missing')
    require('cookie' in comma_tokens(headers, 'vary'), 'Guide shelf vary header missing Cookie')
    shelf = response_json(headers, body, 'Signed-out guide shelf response is invalid')
    require(
        shelf.get('ok') is False and shelf.get('code') == expected_shelf_code,
        'Signed-out guide shelf response is invalid',
    )
    checks.append({
        'check': 'signed-out-guide-shelf',
        'method': 'GET',
        'path': SHELF_PATH,
        'status': expected_shelf_status,
        'result': 'PASS',
    })

    status, headers, body = fetch_url(
        urljoin(base + '/', CONSENT_PATH),
        method='POST',
        headers={
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Origin': base,
        },
        data=b'{"accepted":true,"version":"v2"}',
    )
    require(status == 403, 'v2 consent acceptance was not denied')
    require(not header_values(headers, 'set-cookie'), 'v2 consent denial set a cookie')
    consent = response_json(headers, body, 'v2 consent denial response is invalid')
    require(
        consent.get('ok') is False and consent.get('code') == 'FORBIDDEN',
        'v2 consent denial response is invalid',
    )
    checks.append({
        'check': 'v2-consent-denial',
        'method': 'POST',
        'path': CONSENT_PATH,
        'status': 403,
        'result': 'PASS',
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default=PRODUCTION_ORIGIN)
    parser.add_argument('--state', required=True)
    parser.add_argument(
        '--allow-loopback',
        action='store_true',
        help='Permit an owned local HTTP fixture on 127.0.0.1 above port 1024',
    )
    args = parser.parse_args()
    report = {
        'status': 'FAIL',
        'state': args.state if args.state in STATES else 'INVALID',
        'observedAt': datetime.now(timezone.utc).isoformat(),
        'scope': 'credential-free signed-out traveller pilot public boundary',
        'checks': [],
    }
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
