"""Bounded, credential-free checks for the traveller pilot production boundary."""
import argparse
import json
import posixpath
import re
import sys
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote, urljoin, urlsplit, urlunsplit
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
LOOPBACK_ORIGIN = re.compile(r'http://127\.0\.0\.1:([1-9][0-9]{0,4})\Z')
SCHEME_PREFIX = re.compile(r'([A-Za-z][A-Za-z0-9+.-]*):')
MEDIA_TYPE_TOKEN = re.compile(r'[A-Za-z0-9!#$&^_.+-]+\Z')
URL_WHITESPACE = ' \t\r\n\f'
TIMEOUT_SECONDS = 15
RESPONSE_LIMIT = 4 * 1024 * 1024
REDIRECT_LIMIT = 4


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
        super().__init__(convert_charrefs=True)
        self.hrefs = []
        self.base_href = None
        self.has_base_href = False

    def handle_starttag(self, tag, attrs):
        name = tag.lower()
        if name == 'base' and not self.has_base_href:
            for key, value in attrs:
                if key.lower() == 'href' and value is not None:
                    self.base_href = value
                    self.has_base_href = True
                    break
            return
        if name == 'a':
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
    require(all(0x21 <= ord(character) <= 0x7e for character in raw), 'Unapproved target')
    try:
        parsed = urlsplit(raw)
        port = parsed.port
        hostname = parsed.hostname
        username = parsed.username
        secret = parsed.password
    except (TypeError, ValueError):
        raise CheckFailed('Unapproved target') from None
    require(username is None and secret is None, 'URL credentials are forbidden')
    production = raw == PRODUCTION_ORIGIN
    loopback_match = LOOPBACK_ORIGIN.fullmatch(raw)
    loopback = (
        bool(getattr(args, 'allow_loopback', False))
        and loopback_match is not None
        and hostname == '127.0.0.1'
        and port == int(loopback_match.group(1))
        and 1024 < port <= 65535
    )
    require(
        (production or loopback)
        and parsed.path == ''
        and not parsed.query
        and not parsed.fragment,
        'Unapproved target',
    )
    return raw


def header_values(headers, name):
    wanted = name.lower()
    values = []
    for key, value in headers.items():
        if str(key).lower() == wanted:
            values.append(str(value))
    return values


def split_header_list(value):
    items = []
    current = []
    quoted = False
    escaped = False
    for character in value:
        if escaped:
            current.append(character)
            escaped = False
        elif quoted and character == '\\':
            current.append(character)
            escaped = True
        elif character == '"':
            current.append(character)
            quoted = not quoted
        elif character == ',' and not quoted:
            items.append(''.join(current))
            current = []
        else:
            current.append(character)
    if quoted or escaped:
        return []
    items.append(''.join(current))
    return items


def header_item_names(headers, name):
    names = set()
    for value in header_values(headers, name):
        for item in split_header_list(value):
            item = item.strip()
            if not item:
                continue
            item_name = item.split('=', 1)[0].strip().lower()
            if item_name:
                names.add(item_name)
    return names


def require_media_type(headers, expected, message):
    values = header_values(headers, 'content-type')
    require(len(values) == 1, message)
    essence = values[0].split(';', 1)[0].strip().lower()
    type_part, separator, subtype_part = essence.partition('/')
    require(
        bool(separator)
        and bool(MEDIA_TYPE_TOKEN.fullmatch(type_part))
        and bool(MEDIA_TYPE_TOKEN.fullmatch(subtype_part))
        and essence == expected,
        message,
    )


def require_identity_encoding(headers, message):
    for value in header_values(headers, 'content-encoding'):
        for part in value.split(','):
            encoding = part.strip().lower()
            require(not encoding or encoding == 'identity', message)


def validate_framing(headers, body, message):
    transfer_values = header_values(headers, 'transfer-encoding')
    transfer_codings = []
    for value in transfer_values:
        for part in value.split(','):
            coding = part.strip().lower()
            if coding:
                transfer_codings.append(coding)
    lengths = []
    for value in header_values(headers, 'content-length'):
        for part in value.split(','):
            part = part.strip()
            require(bool(part) and part.isdigit(), message)
            lengths.append(int(part))
    if transfer_values:
        require(transfer_codings == ['chunked'] and not lengths, message)
        return
    if lengths:
        require(len(set(lengths)) == 1 and len(body) == lengths[0], message)


def response_json(headers, body, message):
    require_media_type(headers, 'application/json', message)
    try:
        data = json.loads(body.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise CheckFailed(message) from None
    require(isinstance(data, dict), message)
    return data


def normalize_path(path):
    decoded = unquote(path or '/')
    last_segment = decoded.rsplit('/', 1)[-1]
    trailing_slash = decoded.endswith('/') or last_segment in ('.', '..')
    normalized = posixpath.normpath(decoded)
    while normalized.startswith('//'):
        normalized = normalized[1:]
    if not normalized.startswith('/'):
        normalized = '/' + normalized
    if normalized == '/.':
        normalized = '/'
    if trailing_slash and normalized != '/':
        normalized += '/'
    return normalized


def resolve_reference(reference, base_url, message, require_http=False):
    require(isinstance(reference, str), message)
    text = reference.strip(URL_WHITESPACE)
    require(
        not any(character.isspace() or ord(character) < 0x20 or ord(character) == 0x7f
                for character in text)
        and '\\' not in text,
        message,
    )
    scheme_match = SCHEME_PREFIX.match(text)
    if scheme_match:
        reference_scheme = scheme_match.group(1).lower()
        if reference_scheme in ('http', 'https'):
            remainder = text[scheme_match.end():]
            require(remainder.startswith('//'), message)
            authority = remainder[2:]
            for delimiter in ('/', '?', '#'):
                authority = authority.split(delimiter, 1)[0]
            require(bool(authority), message)
        elif require_http:
            raise CheckFailed(message)
    elif text.startswith('//'):
        require(len(text) > 2 and text[2] not in '/?#', message)
        authority = text[2:]
        for delimiter in ('/', '?', '#'):
            authority = authority.split(delimiter, 1)[0]
        require(bool(authority), message)
    try:
        resolved = base_url if text == '' else urljoin(base_url, text)
        parsed = urlsplit(resolved)
        port = parsed.port
        hostname = parsed.hostname
        username = parsed.username
        secret = parsed.password
    except (TypeError, ValueError):
        raise CheckFailed(message) from None
    scheme = parsed.scheme.lower()
    if scheme not in ('http', 'https'):
        if require_http:
            raise CheckFailed(message)
        return None
    require(username is None and secret is None, 'URL credentials are forbidden')
    require(bool(hostname), message)
    if port is None:
        port = 443 if scheme == 'https' else 80
    normalized_path = normalize_path(parsed.path)
    encoded_path = quote(normalized_path, safe="/:@-._~!$&'()*+,;=")
    normalized_url = urlunsplit((scheme, parsed.netloc, encoded_path, parsed.query, ''))
    return {
        'url': normalized_url,
        'origin': (scheme, hostname.lower(), port),
        'path': normalized_path,
        'query': parsed.query,
    }


def is_contextual_target(target, expected_origin):
    if target is None or target['origin'] != expected_origin:
        return False
    path = target['path'].rstrip('/') or '/'
    return path in CONTEXTUAL_PATHS and 'planSource' in parse_qs(
        target['query'],
        keep_blank_values=True,
    )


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
            headers = response.headers
            status = response.code
            try:
                body = response.read(RESPONSE_LIMIT + 1)
            except (TimeoutError, OSError, HTTPException):
                raise CheckFailed(f'{method} transport failed') from None
            require(len(body) <= RESPONSE_LIMIT, f'{method} response exceeds size bound')
            validate_framing(headers, body, f'{method} response framing is invalid')
            require_identity_encoding(headers, f'{method} content encoding is unsupported')
            return status, headers, body

    def public_page(path):
        current_url = urljoin(base + '/', path)
        for _ in range(REDIRECT_LIMIT + 1):
            status, headers, body = fetch_url(current_url)
            if status in REDIRECT_STATUSES:
                locations = header_values(headers, 'location')
                require(len(locations) == 1 and bool(locations[0].strip()), 'Page redirect has no destination')
                try:
                    target = resolve_reference(
                        locations[0],
                        current_url,
                        'Malformed page redirect',
                        require_http=True,
                    )
                except CheckFailed:
                    raise CheckFailed('Malformed page redirect') from None
                require(target['origin'] == expected_origin, 'Foreign page redirect')
                require(
                    not is_contextual_target(target, expected_origin),
                    'Contextual pilot link exposed on public page',
                )
                current_url = target['url']
                continue
            require(status == 200, 'Public page is unavailable')
            require_media_type(headers, 'text/html', 'Public page is unavailable')
            text = body.decode('utf-8', errors='replace')
            parser = AnchorParser()
            try:
                parser.feed(text)
                parser.close()
            except (AssertionError, ValueError):
                raise CheckFailed('Malformed public page HTML') from None
            document_base = current_url
            if parser.has_base_href:
                base_target = resolve_reference(
                    parser.base_href,
                    current_url,
                    'Malformed anchor target',
                    require_http=True,
                )
                document_base = base_target['url']
            for href in parser.hrefs:
                target = resolve_reference(href, document_base, 'Malformed anchor target')
                require(
                    not is_contextual_target(target, expected_origin),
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
    require(
        {'private', 'no-store'} <= header_item_names(headers, 'cache-control'),
        'Guide shelf cache fence missing',
    )
    require('cookie' in header_item_names(headers, 'vary'), 'Guide shelf vary header missing Cookie')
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


def initial_report(state):
    return {
        'status': 'FAIL',
        'state': state,
        'observedAt': datetime.now(timezone.utc).isoformat(),
        'scope': 'credential-free signed-out traveller pilot public boundary',
        'checks': [],
    }


def main():
    parser = QuietArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--base-url', default=PRODUCTION_ORIGIN)
    parser.add_argument('--state', required=True)
    parser.add_argument(
        '--allow-loopback',
        action='store_true',
        help='Permit an owned local HTTP fixture on 127.0.0.1 above port 1024',
    )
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
