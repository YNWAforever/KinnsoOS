"""Bounded, credential-free checks for the traveller pilot production boundary."""
import argparse
import codecs
import json
import re
import sys
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, unquote, urljoin, urlsplit, urlunsplit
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
FLOW_PATH = '/api/journey-flow'
CONTEXTUAL_PATHS = frozenset(('/en/workroom/plan', '/zh-HK/workroom/plan'))
REDIRECT_STATUSES = frozenset((301, 302, 303, 307, 308))
LOOPBACK_ORIGIN = re.compile(r'http://127\.0\.0\.1:([1-9][0-9]{0,4})\Z')
TOKEN_PUNCTUATION = frozenset("!#$%&'*+-.^_`|~")
HEX_DIGITS = frozenset('0123456789abcdefABCDEF')
SUPPORTED_HTML_CODECS = {
    'utf-8': 'utf-8-sig',
    'utf8': 'utf-8-sig',
    'us-ascii': 'ascii',
    'ascii': 'ascii',
    'utf-16': 'utf-16',
    'utf16': 'utf-16',
    'utf-16le': 'utf-16-le',
    'utf-16-le': 'utf-16-le',
    'utf-16be': 'utf-16-be',
    'utf-16-be': 'utf-16-be',
}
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

    def _no_redirect(self, req, fp, code, msg, headers):
        return None

    http_error_301 = _no_redirect
    http_error_302 = _no_redirect
    http_error_303 = _no_redirect
    http_error_307 = _no_redirect
    http_error_308 = _no_redirect


class AnchorParser(HTMLParser):
    if 'textarea' not in getattr(HTMLParser, 'RCDATA_CONTENT_ELEMENTS', ()):
        CDATA_CONTENT_ELEMENTS = (*HTMLParser.CDATA_CONTENT_ELEMENTS, 'textarea')

    def __init__(self):
        # Keep escaped text distinct from markup. Attribute values are still decoded.
        super().__init__(convert_charrefs=False)
        self.hrefs = []
        self.base_href = None
        self.saw_template = False
        self.saw_foreign = False
        self.foreign_tags = []

    def handle_starttag(self, tag, attrs):
        # HTMLParser cannot tell which end tags a browser ignores at integration
        # points. Never let an end tag restore trust in a later document base.
        if self.foreign_tags or tag in ('svg', 'math'):
            self.foreign_tags.append(tag)
            self.saw_foreign = True
        if tag == 'template':
            self.saw_template = True
        elif tag == 'base':
            for key, value in attrs:
                if key == 'href':
                    require(
                        self.base_href is None and not self.saw_template and not self.saw_foreign,
                        'Ambiguous document base',
                    )
                    self.base_href = value or ''
        elif tag == 'a':
            for key, value in attrs:
                if key == 'href' or (self.saw_foreign and key == 'xlink:href'):
                    self.hrefs.append(value or '')

    def handle_endtag(self, tag):
        if self.foreign_tags:
            require(self.foreign_tags[-1] == tag, 'Ambiguous foreign markup')
            self.foreign_tags.pop()

    def unknown_decl(self, data):
        raise CheckFailed('Ambiguous HTML declaration')

    def handle_data(self, data):
        # HTMLParser can deliver a foreign element's children (e.g. SVG title)
        # as text. Reject ambiguous tokenization without inferring URLs from text.
        if self.foreign_tags and re.search(r'<(?:a|base)(?=[\t\n\f\r />])', data, re.IGNORECASE):
            raise CheckFailed('Ambiguous foreign markup')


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


def split_quoted_header(value, delimiter):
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
        elif character == delimiter and not quoted:
            items.append(''.join(current))
            current = []
        else:
            current.append(character)
    if quoted or escaped:
        return []
    items.append(''.join(current))
    return items


def standalone_cache_directives(headers):
    # Compare whole list members. A field-qualified private directive only
    # protects the named fields, and no-store takes no argument.
    value = ','.join(header_values(headers, 'cache-control'))
    return {item.strip(' \t').lower() for item in split_quoted_header(value, ',')}


def vary_field_names(headers, message):
    names = set()
    for value in header_values(headers, 'vary'):
        for part in value.split(','):
            field_name = part.strip()
            require(is_http_token(field_name), message)
            names.add(field_name.lower())
    return names


def media_type_parameters(headers, expected, message):
    values = header_values(headers, 'content-type')
    require(len(values) == 1, message)
    parts = split_quoted_header(values[0], ';')
    require(bool(parts), message)
    essence = parts[0].strip().lower()
    type_part, separator, subtype_part = essence.partition('/')
    require(
        bool(separator)
        and is_http_token(type_part)
        and is_http_token(subtype_part)
        and essence == expected,
        message,
    )
    parameters = {}
    for raw_item in parts[1:]:
        item = raw_item.strip()
        require(bool(item) and '=' in item, message)
        name, value = item.split('=', 1)
        name = name.strip().lower()
        value = value.strip()
        require(is_http_token(name), message)
        if len(value) >= 2 and value.startswith('"') and value.endswith('"'):
            inner = value[1:-1]
            decoded = []
            escaped = False
            for character in inner:
                if escaped:
                    decoded.append(character)
                    escaped = False
                elif character == '\\':
                    escaped = True
                else:
                    decoded.append(character)
            require(not escaped, message)
            value = ''.join(decoded)
        else:
            require(is_http_token(value), message)
        require(name not in parameters, message)
        parameters[name] = value
    return parameters


def require_media_type(headers, expected, message):
    return media_type_parameters(headers, expected, message)


def require_identity_encoding(headers, message):
    for value in header_values(headers, 'content-encoding'):
        for part in value.split(','):
            encoding = part.strip().lower()
            require(not encoding or encoding == 'identity', message)


def validate_framing(headers, body, message):
    transfer_values = header_values(headers, 'transfer-encoding')
    lengths = []
    for value in header_values(headers, 'content-length'):
        for part in value.split(','):
            part = part.strip()
            require(bool(part) and part.isdigit(), message)
            lengths.append(int(part))
    if transfer_values:
        require(
            len(transfer_values) == 1
            and transfer_values[0].lower() == 'chunked'
            and not lengths,
            message,
        )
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


def decode_html(headers, body):
    parameters = require_media_type(headers, 'text/html', 'Public page is unavailable')
    if body.startswith(codecs.BOM_UTF8):
        codec = 'utf-8-sig'
    elif body.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        codec = 'utf-16'
    else:
        charset = parameters.get('charset')
        if charset is None:
            codec = 'utf-8'
        else:
            codec = SUPPORTED_HTML_CODECS.get(charset.lower())
            require(codec is not None, 'Unsupported public page charset')
    try:
        text = body.decode(codec, errors='strict')
    except (UnicodeDecodeError, LookupError):
        raise CheckFailed('Malformed public page encoding') from None
    if codec in ('utf-16-le', 'utf-16-be') and text.startswith('\ufeff'):
        text = text[1:]
    require('\x00' not in text, 'Malformed public page encoding')
    return text


def validate_percent_escapes(text, message):
    index = 0
    while True:
        percent = text.find('%', index)
        if percent < 0:
            return
        require(
            percent + 2 < len(text)
            and text[percent + 1] in HEX_DIGITS
            and text[percent + 2] in HEX_DIGITS,
            message,
        )
        index = percent + 3


def normalize_path_segments(path):
    if not path:
        return '/'
    if not path.startswith('/'):
        path = '/' + path
    segments = path.split('/')
    normalized = [segments[0]]
    last_index = len(segments) - 1
    for index in range(1, len(segments)):
        segment = segments[index]
        lowered = segment.lower()
        if lowered in ('.', '%2e'):
            if index == last_index:
                normalized.append('')
            continue
        if lowered in ('..', '.%2e', '%2e.', '%2e%2e'):
            if len(normalized) > 1:
                normalized.pop()
            if index == last_index:
                normalized.append('')
            continue
        normalized.append(segment)
    return '/'.join(normalized) or '/'


def merge_reference_path(base_path, reference_path):
    if reference_path == '':
        return base_path or '/'
    if reference_path.startswith('/'):
        return reference_path
    separator = base_path.rfind('/')
    directory = base_path[:separator + 1] if separator >= 0 else '/'
    return directory + reference_path


def resolve_reference(reference, base_url, message, require_http=False):
    require(isinstance(reference, str), message)
    text = reference.strip(URL_WHITESPACE)
    require(
        not any(character.isspace() or ord(character) < 0x20 or ord(character) == 0x7f
                for character in text)
        and '\\' not in text,
        message,
    )
    validate_percent_escapes(text, message)
    try:
        reference_parts = urlsplit(text)
        base_parts = urlsplit(base_url)
    except (TypeError, ValueError):
        raise CheckFailed(message) from None
    reference_scheme = reference_parts.scheme.lower()
    if reference_scheme:
        if reference_scheme not in ('http', 'https'):
            if require_http:
                raise CheckFailed(message)
            return None
        scheme = reference_scheme
        netloc = reference_parts.netloc
        require(bool(netloc), message)
        merged_path = reference_parts.path
        query = reference_parts.query
    elif text.startswith('//'):
        scheme = base_parts.scheme.lower()
        netloc = reference_parts.netloc
        require(bool(netloc), message)
        merged_path = reference_parts.path
        query = reference_parts.query
    else:
        scheme = base_parts.scheme.lower()
        netloc = base_parts.netloc
        merged_path = merge_reference_path(base_parts.path, reference_parts.path)
        if reference_parts.path:
            query = reference_parts.query
        elif '?' in text.split('#', 1)[0]:
            query = reference_parts.query
        else:
            query = base_parts.query
    # Browsers decode host escapes and map Unicode domain characters before
    # comparing origins. Do not classify an ambiguous authority as foreign.
    require(netloc.isascii() and '%' not in netloc, message)
    normalized_path = normalize_path_segments(merged_path)
    normalized_url = urlunsplit((scheme, netloc, normalized_path, query, ''))
    try:
        parsed = urlsplit(normalized_url)
        port = parsed.port
        hostname = parsed.hostname
        username = parsed.username
        secret = parsed.password
    except (TypeError, ValueError):
        raise CheckFailed(message) from None
    require(parsed.scheme.lower() in ('http', 'https'), message)
    require(bool(hostname), message)
    require(username is None and secret is None, 'URL credentials are forbidden')
    if port is None:
        port = 443 if scheme == 'https' else 80
    return {
        'url': normalized_url,
        'origin': (scheme, hostname.lower(), port),
        'path': normalized_path,
        'query': query,
    }


def is_contextual_target(target, expected_origin):
    if target is None or target['origin'] != expected_origin:
        return False
    decoded_path = normalize_path_segments(unquote(target['path']))
    compact = '/'.join(part for part in decoded_path.split('/') if part)
    path = ('/' + compact).rstrip('/') or '/'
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
            # HTTPMessage can stop parsing at a malformed field and silently
            # omit later fields, including Set-Cookie. Reject folded fields too.
            require(not headers.defects and all(
                is_http_token(key) and '\r' not in value and '\n' not in value
                for key, value in headers.raw_items()
            ), 'Malformed response headers')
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
            text = decode_html(headers, body)
            parser = AnchorParser()
            try:
                parser.feed(text)
                parser.close()
            except (AssertionError, ValueError):
                raise CheckFailed('Malformed public page HTML') from None
            document_base = current_url
            if parser.base_href is not None:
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
        {'private', 'no-store'} <= standalone_cache_directives(headers),
        'Guide shelf cache fence missing',
    )
    vary_names = vary_field_names(headers, 'Guide shelf vary header is invalid')
    require('cookie' in vary_names, 'Guide shelf vary header missing Cookie')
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

    def post_json(path, payload):
        return fetch_url(
            urljoin(base + '/', path),
            method='POST',
            headers={
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'Origin': base,
            },
            data=payload,
        )

    status, headers, body = post_json(CONSENT_PATH, b'{"accepted":true,"version":"v2"}')
    require(status in (403, 503), 'v2 consent acceptance was not denied')
    require(not header_values(headers, 'set-cookie'), 'v2 consent denial set a cookie')
    consent = response_json(headers, body, 'v2 consent denial response is invalid')
    require(
        consent.get('ok') is False and (
            (status == 403 and consent.get('code') == 'FORBIDDEN')
            or (status == 503 and consent.get('code') == 'UNAVAILABLE'
                and consent.get('retryable') is True)
        ),
        'v2 consent denial response is invalid',
    )
    checks.append({
        'check': 'v2-consent-denial',
        'method': 'POST',
        'path': CONSENT_PATH,
        'status': status,
        'result': 'PASS',
    })

    # Even with measurement accidentally enabled, this request has neither
    # a grant cookie nor a valid flowId, stage or context to record.
    status, headers, body = post_json(FLOW_PATH, b'{}')
    require(status == 404, 'Journey flow endpoint is not disabled')
    require(not header_values(headers, 'set-cookie'), 'Journey flow denial set a cookie')
    flow = response_json(headers, body, 'Journey flow denial response is invalid')
    require(
        flow.get('ok') is False and flow.get('code') == 'NOT_FOUND',
        'Journey flow denial response is invalid',
    )
    checks.append({
        'check': 'journey-flow-denial',
        'method': 'POST',
        'path': FLOW_PATH,
        'status': 404,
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
