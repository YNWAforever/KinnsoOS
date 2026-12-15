"""Owned loopback HTTP fixtures for the traveller pilot production boundary verifier."""
import contextlib
import datetime
import gzip
import importlib.util
import io
import json
import pathlib
import sys
import threading
import types
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock


SPEC = importlib.util.spec_from_file_location(
    'traveller_pilot_verifier',
    pathlib.Path(__file__).with_name('verify-traveller-pilot-production.py'),
)
verifier = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verifier)


PAGES = (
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
CHECK_COUNT = len(PAGES) + 3
CONSENT_BODY = b'{"accepted":true,"version":"v2"}'


class LoopbackFixture:
    def __init__(self):
        self.lock = threading.Lock()
        self.requests = []
        self.responses = []
        self.reset('closed')
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def record(self, method):
                length = int(self.headers.get('Content-Length', '0') or '0')
                body = self.rfile.read(length) if length else b''
                headers = {key.lower(): value for key, value in self.headers.items()}
                with fixture.lock:
                    fixture.requests.append({
                        'method': method,
                        'path': self.path,
                        'headers': headers,
                        'body': body,
                    })
                return headers

            def respond(self, method, status, headers, body, raw_body=False):
                if isinstance(body, str):
                    body = body.encode('utf-8')
                headers = list(headers)
                has_transfer = any(key.lower() == 'transfer-encoding' for key, _ in headers)
                chunked = any(
                    key.lower() == 'transfer-encoding' and value.strip().lower() == 'chunked'
                    for key, value in headers
                )
                if not raw_body and not has_transfer and not any(
                    key.lower() == 'content-length' for key, _ in headers
                ):
                    headers.append(('Content-Length', str(len(body))))
                if chunked and not raw_body:
                    body = f'{len(body):X}\r\n'.encode('ascii') + body + b'\r\n0\r\n\r\n'
                with fixture.lock:
                    fixture.responses.append({
                        'method': method,
                        'path': self.path,
                        'status': status,
                    })
                if self.path in fixture.raw_responses:
                    self.wfile.write(fixture.raw_responses[self.path])
                    return
                self.send_response(status)
                for key, value in headers:
                    self.send_header(key, value)
                self.end_headers()
                if body:
                    self.wfile.write(body)

            def do_GET(self):
                self.record('GET')
                override = fixture.page_overrides.get(self.path)
                if override is not None:
                    self.respond(
                        'GET',
                        override['status'],
                        override.get('headers', []),
                        override.get('body', b''),
                        raw_body=override.get('raw_body', False),
                    )
                    return
                if self.path in PAGES:
                    self.respond(
                        'GET',
                        200,
                        [('Content-Type', 'text/html; charset=utf-8')],
                        fixture.clean_page(),
                    )
                    return
                if self.path == SHELF_PATH:
                    default_status = 403 if fixture.state == 'closed' else 401
                    default_code = 'FORBIDDEN' if fixture.state == 'closed' else 'AUTH_REQUIRED'
                    status = fixture.shelf_status if fixture.shelf_status is not None else default_status
                    body = fixture.shelf_body
                    if body is None:
                        body = json.dumps({
                            'ok': False,
                            'code': default_code,
                            'retryable': False,
                        }).encode('utf-8')
                    headers = fixture.shelf_headers
                    if headers is None:
                        headers = [
                            ('content-type', 'application/json'),
                            ('cache-control', 'private, no-store'),
                            ('vary', 'accept-encoding, cookie'),
                        ]
                    self.respond('GET', status, headers, body)
                    return
                self.respond('GET', 404, [('Content-Type', 'text/plain')], b'not found')

            def do_POST(self):
                self.record('POST')
                if self.path == FLOW_PATH:
                    self.respond('POST', fixture.flow_status, fixture.flow_headers, fixture.flow_body)
                    return
                if self.path != CONSENT_PATH:
                    self.respond('POST', 404, [('Content-Type', 'text/plain')], b'not found')
                    return
                headers = fixture.consent_headers
                if headers is None:
                    headers = [
                        ('Content-Type', 'application/json'),
                        ('Cache-Control', 'private, no-store'),
                        ('Vary', 'Cookie'),
                    ]
                self.respond('POST', fixture.consent_status, headers, fixture.consent_body)

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    @property
    def base_url(self):
        return f'http://127.0.0.1:{self.server.server_port}'

    @staticmethod
    def clean_page():
        return (
            '<!doctype html><html><head><title>Fixture</title></head><body>'
            '<a href="/en/places">Places</a>'
            '<a href="/en/workroom/plan">Ordinary planner</a>'
            '<a href="/en/workroom/plan?other=planSource">Not contextual</a>'
            '<script>window.reserved="/en/workroom/plan?planSource=city&cityId=Q8646";</script>'
            '<p>Text only: /zh-HK/workroom/plan?planSource=place</p>'
            '</body></html>'
        )

    def reset(self, state):
        with self.lock:
            self.state = state
            self.requests.clear()
            self.responses.clear()
        self.page_overrides = {}
        self.shelf_status = None
        self.shelf_body = None
        self.shelf_headers = None
        self.consent_status = 403
        self.consent_body = b'{"ok":false,"code":"FORBIDDEN","retryable":false}'
        self.consent_headers = None
        self.flow_status = 404
        self.flow_headers = [('Content-Type', 'application/json')]
        self.flow_body = b'{"ok":false,"code":"NOT_FOUND","retryable":false,"requestId":"private-id"}'
        self.raw_responses = {}

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        self.close()


def run_verify(fixture, state, base_url=None, allow_loopback=True):
    args = types.SimpleNamespace(
        base_url=fixture.base_url if base_url is None else base_url,
        allow_loopback=allow_loopback,
        state=state,
    )
    report = {
        'status': 'FAIL',
        'state': state if state in ('closed', 'pilot') else 'INVALID',
        'observedAt': '2026-12-16T00:00:00+00:00',
        'scope': 'fixture',
        'checks': [],
    }
    verifier.verify(args, report)
    return report


def invoke_main(arguments, stderr=None):
    output = io.StringIO()
    with mock.patch.object(
        sys,
        'argv',
        ['verify-traveller-pilot-production.py', *arguments],
    ), contextlib.redirect_stdout(output), contextlib.redirect_stderr(
        stderr if stderr is not None else io.StringIO(),
    ):
        code = verifier.main()
    return code, output.getvalue()


class TravellerPilotProductionVerifierTest(unittest.TestCase):
    def assert_fails(self, fixture, state, base_url=None, allow_loopback=True):
        with self.assertRaises(verifier.CheckFailed) as caught:
            run_verify(
                fixture,
                state,
                base_url=base_url,
                allow_loopback=allow_loopback,
            )
        return str(caught.exception)

    def test_closed_state_keeps_pages_clean_and_returns_forbidden_for_the_shelf(self):
        with LoopbackFixture() as fixture:
            self.assertGreater(fixture.server.server_port, 1024)
            fixture.reset('closed')

            report = run_verify(fixture, 'closed')

            self.assertEqual(len(report['checks']), CHECK_COUNT)
            self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))
            self.assertEqual(
                [request['path'] for request in fixture.requests if request['method'] == 'GET'],
                [*PAGES, SHELF_PATH],
            )
            posts = [request for request in fixture.requests if request['method'] == 'POST']
            self.assertEqual([request['path'] for request in posts], [CONSENT_PATH, FLOW_PATH])
            self.assertEqual(posts[0]['body'], CONSENT_BODY)
            self.assertEqual(posts[1]['body'], b'{}')
            for post in posts:
                self.assertEqual(post['headers']['origin'], fixture.base_url)
                self.assertEqual(post['headers']['content-type'], 'application/json')
                self.assertNotIn('cookie', post['headers'])
                self.assertNotIn('authorization', post['headers'])
            statuses = {
                (response['method'], response['path']): response['status']
                for response in fixture.responses
            }
            self.assertEqual(statuses[('GET', SHELF_PATH)], 403)
            self.assertEqual(statuses[('POST', CONSENT_PATH)], 403)
            self.assertEqual(statuses[('POST', FLOW_PATH)], 404)
            self.assertEqual(report['checks'][-1], {
                'check': 'journey-flow-denial', 'method': 'POST', 'path': FLOW_PATH,
                'status': 404, 'result': 'PASS',
            })

    def test_configured_pilot_state_keeps_signed_out_shelf_unauthorized(self):
        with LoopbackFixture() as fixture:
            fixture.reset('pilot')
            fixture.shelf_headers = [
                ('CoNtEnT-TyPe', 'application/json'),
                ('CACHE-CONTROL', 'PRIVATE, NO-STORE'),
                ('VARY', 'Accept-Encoding, cOoKiE'),
            ]

            report = run_verify(fixture, 'pilot')

            self.assertEqual(len(report['checks']), CHECK_COUNT)
            self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))
            statuses = {
                (response['method'], response['path']): response['status']
                for response in fixture.responses
            }
            self.assertEqual(statuses[('GET', SHELF_PATH)], 401)
            self.assertEqual(statuses[('POST', CONSENT_PATH)], 403)
            self.assertEqual(statuses[('POST', FLOW_PATH)], 404)
            self.assertEqual(report['checks'][-1], {
                'check': 'journey-flow-denial', 'method': 'POST', 'path': FLOW_PATH,
                'status': 404, 'result': 'PASS',
            })
            self.assertEqual(
                [request['path'] for request in fixture.requests],
                [*PAGES, SHELF_PATH, CONSENT_PATH, FLOW_PATH],
            )

    def test_contextual_link_or_successful_v2_consent_fails_closed(self):
        with LoopbackFixture() as fixture:
            target_page = PAGES[-1]
            destination = '00000000-0000-4000-8000-000000000001'
            contextual_links = {
                'relative': (
                    f'<a href="/en/workroom/plan?planSource=city&amp;cityId=Q8646'
                    f'&amp;destinationId={destination}">Plan</a>'
                ),
                'same-origin-absolute': (
                    f'<a href="{fixture.base_url}/zh-HK/workroom/plan?cityId=Q334'
                    f'&amp;planSource=place&amp;placeId=Q17750009">Plan</a>'
                ),
                'hidden': (
                    '<a hidden aria-hidden="true" style="display:none" '
                    'href="/en/workroom/plan?planSource=answer&amp;cityId=Q8646">.</a>'
                ),
                'percent-encoded-key': (
                    '<A HREF="/zh-HK/workroom/plan?%70lanSource=city&amp;cityId=Q334">Plan</A>'
                ),
                'trailing-slash': (
                    '<a href=" /en/workroom/plan/?planSource=city&amp;cityId=Q8646">Plan</a>'
                ),
                'template-hidden': (
                    '<template><a href="/en/workroom/plan?planSource=place'
                    '&amp;cityId=Q8646">Plan</a></template>'
                ),
            }
            for label, anchor in contextual_links.items():
                with self.subTest(label=label):
                    fixture.reset('closed')
                    fixture.page_overrides[target_page] = {
                        'status': 200,
                        'headers': [('Content-Type', 'text/html; charset=utf-8')],
                        'body': fixture.clean_page() + anchor,
                    }
                    with self.assertRaises(verifier.CheckFailed):
                        run_verify(fixture, 'closed')
                    self.assertFalse(
                        any(request['path'] == CONSENT_PATH for request in fixture.requests)
                    )

            with self.subTest(label='successful-v2-consent'):
                fixture.reset('closed')
                fixture.consent_status = 200
                fixture.consent_body = b'{"ok":true}'
                fixture.consent_headers = [
                    ('Content-Type', 'application/json'),
                    ('Set-Cookie', 'analytics=v2:accepted'),
                ]
                with self.assertRaises(verifier.CheckFailed):
                    run_verify(fixture, 'closed')

    def test_browser_url_resolution_and_raw_target_syntax_fail_closed(self):
        with LoopbackFixture() as fixture:
            target_page = PAGES[-1]
            with self.subTest(label='base-href-relative-anchor'):
                fixture.reset('closed')
                fixture.page_overrides[target_page] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-8')],
                    'body': (
                        '<!doctype html><html><head><base href="/en/workroom/"></head>'
                        '<body><a href="plan?planSource=city&amp;cityId=Q8646">Plan</a>'
                        '</body></html>'
                    ),
                }
                self.assert_fails(fixture, 'closed')
                self.assertFalse(
                    any(request['path'] == CONSENT_PATH for request in fixture.requests)
                )

            with self.subTest(label='encoded-dot-segment-anchor'):
                fixture.reset('closed')
                fixture.page_overrides[target_page] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-8')],
                    'body': fixture.clean_page() + (
                        '<a href="/en/workroom/ignored/%2e%2e/plan?planSource=city'
                        '&amp;cityId=Q8646">Plan</a>'
                    ),
                }
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='mixed-encoded-and-literal-dot-segment-anchor'):
                fixture.reset('closed')
                fixture.page_overrides[target_page] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-8')],
                    'body': fixture.clean_page() + (
                        '<a href="/en/workroom/%2e%2e/../en/workroom/plan?planSource=city'
                        '&amp;cityId=Q8646">Plan</a>'
                    ),
                }
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='encoded-dot-segment-redirect'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [
                        ('Location', '/en/workroom/ignored/%2e%2e/plan?planSource=city&cityId=Q8646'),
                    ],
                    'body': b'',
                }
                self.assert_fails(fixture, 'closed')
                self.assertEqual(len(fixture.requests), 1)

            with self.subTest(label='mixed-dot-segment-redirect'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [
                        ('Location', '/en/workroom/%2e%2e/../en/workroom/plan?planSource=city'),
                    ],
                    'body': b'',
                }
                self.assert_fails(fixture, 'closed')
                self.assertEqual(len(fixture.requests), 1)

            with self.subTest(label='invalid-percent-escape-removed-by-dot-segment'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [('Location', '/en/places/cities/%zz/../q334')],
                    'body': b'',
                }
                self.assert_fails(fixture, 'closed')
                self.assertEqual(len(fixture.requests), 1)

            with self.subTest(label='valid-relative-redirect-preserves-percent-escape'):
                fixture.reset('closed')
                advertised = '/en/places/cities/q%2F334'
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [('Location', '../cities/q%2F334')],
                    'body': b'',
                }
                fixture.page_overrides[advertised] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-8')],
                    'body': fixture.clean_page(),
                }
                report = run_verify(fixture, 'closed')
                self.assertEqual(len(report['checks']), CHECK_COUNT)
                requested = [request['path'] for request in fixture.requests]
                self.assertIn(advertised, requested)
                self.assertNotIn('/en/places/cities/q/334', requested)

            with self.subTest(label='malformed-triple-slash-redirect'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [('Location', 'http:///en/places/cities/q334')],
                    'body': b'',
                }
                self.assert_fails(fixture, 'closed')
                self.assertEqual(len(fixture.requests), 1)

            with self.subTest(label='embedded-tab-in-base-url'):
                fixture.reset('closed')
                self.assert_fails(
                    fixture,
                    'closed',
                    base_url=fixture.base_url.replace('://', '://\t', 1),
                )
                self.assertEqual(fixture.requests, [])

            with self.subTest(label='root-path-in-base-url'):
                fixture.reset('closed')
                self.assert_fails(fixture, 'closed', base_url=fixture.base_url + '/')
                self.assertEqual(fixture.requests, [])

    def test_template_base_cannot_hide_contextual_anchor(self):
        with LoopbackFixture() as inert_origin, LoopbackFixture() as fixture:
            target_page = PAGES[-1]
            bodies = (
                (
                    f'<template><base href="{inert_origin.base_url}/"></template>'
                    '<a href="/en/workroom/plan?planSource=city&amp;cityId=Q8646">Plan</a>'
                ),
                (
                    f'<template/><base href="{inert_origin.base_url}/"></template>'
                    '<a href="/en/workroom/plan?planSource=city&amp;cityId=Q8646">Plan</a>'
                ),
                (
                    '<svg><template/></svg>'
                    '<base href="/en/workroom/">'
                    '<a href="plan?planSource=city&amp;cityId=Q8646">Plan</a>'
                ),
            )
            for label, body in zip(
                ('template', 'self-closing-template', 'svg-self-closing-template'),
                bodies,
            ):
                with self.subTest(label=label):
                    fixture.reset('closed')
                    fixture.page_overrides[target_page] = {
                        'status': 200,
                        'headers': [('Content-Type', 'text/html; charset=utf-8')],
                        'body': body,
                    }
                    self.assert_fails(fixture, 'closed')
            self.assertEqual(inert_origin.requests, [])

    def test_foreign_markup_cannot_hide_a_live_base_or_anchor(self):
        relative_link = (
            '<base href="/en/workroom/">'
            '<a href="plan?planSource=city&amp;cityId=Q8646">Plan</a>'
        )
        cases = {
            'cdata-in-foreignobject-html': (
                '<svg><foreignObject><div><![CDATA[>'
                '<a href="/en/workroom/plan?planSource=city">Plan</a>'
                ']]></div></foreignObject><template/></svg>'
            ),
            'cdata-in-html': (
                '<div><![CDATA[><a href="/zh-HK/workroom/plan?planSource=city">Plan</a>]]></div>'
            ),
            'raw-text-inside-svg': (
                '<svg><g><textarea><a href="/en/workroom/plan?planSource=city">Plan</a>'
                '</textarea></g></svg>'
            ),
            'stray-svg-end-in-html': (
                '<svg><foreignObject><div></svg></div></foreignObject>'
                '<template/></svg>' + relative_link
            ),
            'stray-math-end-in-html': (
                '<math><annotation-xml encoding="text/html"><div></math></div>'
                '</annotation-xml><template/></math>' + relative_link
            ),
            'stray-svg-end-before-inert-base': (
                '<svg><foreignObject><div></svg></div></foreignObject>'
                '<base href="/elsewhere/"/></svg>'
                '<a href="../../workroom/plan?planSource=city">Plan</a>'
            ),
            'svg-title-with-html-anchor': (
                '<svg><title><a href="/en/workroom/plan?planSource=city">Plan</a>'
                '</title></svg>'
            ),
            'svg-xlink-anchor': (
                '<svg xmlns:xlink="http://www.w3.org/1999/xlink">'
                '<a xlink:href="/zh-HK/workroom/plan?planSource=city"><path/></a></svg>'
            ),
        }
        with LoopbackFixture() as fixture:
            for label, body in cases.items():
                with self.subTest(label=label):
                    fixture.reset('closed')
                    fixture.page_overrides[PAGES[0]] = {
                        'status': 200,
                        'headers': [('Content-Type', 'text/html; charset=utf-8')],
                        'body': body,
                    }
                    self.assert_fails(fixture, 'closed')
                    self.assertEqual([request['path'] for request in fixture.requests], [PAGES[0]])

    def test_inert_html_after_inline_svg_is_safe(self):
        anchor = "<a href='/en/workroom/plan?planSource=city'>Plan</a>"
        cases = {
            'textarea': f'<textarea>{anchor}</textarea>',
            'json-script': f'<script type="application/json">{{"example":"{anchor}"}}</script>',
        }
        with LoopbackFixture() as fixture:
            for label, content in cases.items():
                with self.subTest(label=label):
                    fixture.reset('closed')
                    fixture.page_overrides[PAGES[0]] = {
                        'status': 200,
                        'headers': [('Content-Type', 'text/html; charset=utf-8')],
                        'body': '<svg><path d="M0 0h24"/></svg>' + content,
                    }
                    report = run_verify(fixture, 'closed')
                    self.assertEqual(len(report['checks']), CHECK_COUNT)
                    self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))

                    fixture.page_overrides[PAGES[0]]['body'] += anchor
                    self.assertEqual(
                        self.assert_fails(fixture, 'closed'),
                        'Contextual pilot link exposed on public page',
                    )

    def test_inline_svg_and_streaming_template_are_safe(self):
        with LoopbackFixture() as fixture:
            fixture.page_overrides[PAGES[0]] = {
                'status': 200,
                'headers': [('Content-Type', 'text/html; charset=utf-8')],
                'body': (
                    '<!doctype html><html><head><base href="/en/"></head><body>'
                    '<svg viewBox="0 0 24 24"><title>Places</title>'
                    '<g><path d="M0 0h24v24Z"/><svg><circle r="2"/></svg></g></svg>'
                    '<!--$?--><template id="B:0"></template><!--/$-->'
                    '<a href="places">Places</a><p>&lt;a href="places"&gt;</p>'
                    '<script>self.__next_f=[]</script>'
                    '</body></html>'
                ),
            }
            report = run_verify(fixture, 'closed')
            self.assertEqual(len(report['checks']), CHECK_COUNT)
            self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))

    def test_api_outcome_headers_or_set_cookie_mismatch_fails_closed(self):
        with LoopbackFixture() as fixture:
            cases = (
                ('closed shelf returned unauthorized', 'closed', {
                    'shelf_status': 401,
                }),
                ('pilot shelf returned forbidden', 'pilot', {
                    'shelf_status': 403,
                }),
                ('cache control missing private', 'closed', {
                    'shelf_headers': [
                        ('Content-Type', 'application/json'),
                        ('cache-control', 'no-store'),
                        ('vary', 'Cookie'),
                    ],
                }),
                ('cache control missing no-store', 'closed', {
                    'shelf_headers': [
                        ('Content-Type', 'application/json'),
                        ('cache-control', 'private'),
                        ('vary', 'Cookie'),
                    ],
                }),
                ('vary missing cookie', 'closed', {
                    'shelf_headers': [
                        ('Content-Type', 'application/json'),
                        ('cache-control', 'private, no-store'),
                        ('vary', 'Accept-Encoding'),
                    ],
                }),
                ('shelf reported success', 'closed', {
                    'shelf_body': b'{"ok":true,"code":"FORBIDDEN"}',
                }),
                ('consent accepted', 'closed', {
                    'consent_status': 200,
                    'consent_body': b'{"ok":true}',
                }),
                ('consent denial set cookie', 'closed', {
                    'consent_headers': [
                        ('Content-Type', 'application/json'),
                        ('SeT-CoOkIe', 'session=private-cookie'),
                    ],
                }),
                ('unavailable consent denial set cookie', 'closed', {
                    'consent_status': 503,
                    'consent_body': b'{"ok":false,"code":"UNAVAILABLE","retryable":true}',
                    'consent_headers': [
                        ('Content-Type', 'application/json'),
                        ('Set-Cookie', 'session=private-cookie'),
                    ],
                }),
                ('consent returned wrong code', 'closed', {
                    'consent_body': b'{"ok":false,"code":"AUTH_REQUIRED"}',
                }),
                ('consent unavailable denied retry', 'closed', {
                    'consent_status': 503,
                    'consent_body': b'{"ok":false,"code":"UNAVAILABLE","retryable":false}',
                }),
                ('consent unavailable returned wrong code', 'closed', {
                    'consent_status': 503,
                    'consent_body': b'{"ok":false,"code":"FORBIDDEN","retryable":true}',
                }),
                ('consent response was not JSON', 'closed', {
                    'consent_body': b'private-body-not-json',
                }),
            )
            for label, state, overrides in cases:
                with self.subTest(label=label):
                    fixture.reset(state)
                    for name, value in overrides.items():
                        setattr(fixture, name, value)
                    message = self.assert_fails(fixture, state)
                    self.assertNotIn('private-body', message)
                    self.assertNotIn('private-cookie', message)

    def test_unconfigured_telemetry_consent_stays_fail_closed_without_a_grant(self):
        with LoopbackFixture() as fixture:
            for state in ('closed', 'pilot'):
                with self.subTest(state=state):
                    fixture.reset(state)
                    fixture.consent_status = 503
                    fixture.consent_body = (
                        b'{"ok":false,"code":"UNAVAILABLE","retryable":true,'
                        b'"requestId":"private-request"}'
                    )

                    report = run_verify(fixture, state)

                    self.assertEqual(len(report['checks']), CHECK_COUNT)
                    self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))
                    consent = next(
                        check for check in report['checks']
                        if check['check'] == 'v2-consent-denial'
                    )
                    self.assertEqual(consent['status'], 503)
                    self.assertNotIn('private-request', json.dumps(report))
                    self.assertNotIn(
                        'cookie',
                        {
                            key.lower()
                            for request in fixture.requests
                            for key in request['headers']
                        },
                    )

    def assert_sanitized_failure(self, fixture, failure):
        stderr = io.StringIO()
        code, output = invoke_main([
            '--base-url', fixture.base_url, '--allow-loopback', '--state', fixture.state,
        ], stderr=stderr)
        self.assertEqual(code, 1)
        self.assertEqual(stderr.getvalue(), '')
        report = json.loads(output)
        self.assertEqual(report['status'], 'FAIL')
        self.assertEqual(report['failure'], failure)
        self.assertNotIn('private-', output)
        self.assertNotIn(fixture.base_url, output)

    def test_header_defects_cannot_hide_a_cookie(self):
        # Valid framing and payload before/after the broken field. HTTPMessage
        # drops the following Set-Cookie and records a parsing defect instead.
        cases = (
            (CONSENT_PATH, b'403 Forbidden', b'Content-Type: application/json',
             b'{"ok":false,"code":"FORBIDDEN","extra":"private-body"}'),
            (PAGES[0], b'200 OK', b'Content-Type: text/html', b'<p>private-body</p>'),
            (PAGES[0], b'302 Found', b'Location: /en/places/cities/q334', b'private-body'),
            (SHELF_PATH, b'403 Forbidden',
             b'Content-Type: application/json\r\nVary: Cookie\r\nCache-Control: private, no-store',
             b'{"ok":false,"code":"FORBIDDEN","extra":"private-body"}'),
            (FLOW_PATH, b'404 Not Found', b'Content-Type: application/json',
             b'{"ok":false,"code":"NOT_FOUND","extra":"private-body"}'),
        )
        with LoopbackFixture() as fixture:
            for path, status, fields, body in cases:
                with self.subTest(path=path, status=status):
                    fixture.reset('closed')
                    fixture.raw_responses[path] = (
                        b'HTTP/1.1 ' + status + b'\r\n' + fields
                        + b'\r\nContent-Length: ' + str(len(body)).encode('ascii')
                        + b'\r\nprivate-broken-header\r\nSet-Cookie: grant=private-cookie\r\n\r\n'
                        + body
                    )
                    self.assert_sanitized_failure(fixture, 'Malformed response headers')
                    self.assertEqual(fixture.requests[-1]['path'], path)

    def test_shelf_requires_standalone_cache_directives(self):
        with LoopbackFixture() as fixture:
            for value in (
                'extension="prefix,private,no-store,suffix"',
                'private="Set-Cookie", no-store',
                'private, no-store=false',
                'private="Set-Cookie", no-store=false',
                'private = true, no-store',
                'private, no-store = "private-value"',
            ):
                with self.subTest(cache_control=value):
                    fixture.reset('closed')
                    fixture.shelf_headers = [
                        ('Content-Type', 'application/json'),
                        ('Cache-Control', value), ('Vary', 'Cookie'),
                    ]
                    self.assert_sanitized_failure(fixture, 'Guide shelf cache fence missing')
            fixture.reset('closed')
            fixture.shelf_headers = [
                ('Content-Type', 'application/json; charset=utf-8'),
                ('Cache-Control', 'extension="a,b", PRIVATE'),
                ('Cache-Control', 'No-Store'), ('Vary', 'Cookie'),
            ]
            self.assertEqual(len(run_verify(fixture, 'closed')['checks']), CHECK_COUNT)

    def test_ambiguous_http_authorities_fail_before_origin_comparison(self):
        with LoopbackFixture() as fixture:
            port = fixture.server.server_port
            plan = '/en/workroom/plan?planSource=city&amp;extra=private-link'
            for authority in (
                f'http://%3127.0.0.1:{port}',
                f'//127%2e0%2E0%2e1:{port}',
                'https://%6binnso.invalid',
                'https://kinnso%2einvalid',
                'https://kinnso\u3002invalid',
                'https://kinnso\t.invalid',
                'https://kinnso.invalid\\other',
            ):
                with self.subTest(authority=authority):
                    fixture.reset('closed')
                    fixture.page_overrides[PAGES[0]] = {
                        'status': 200, 'headers': [('Content-Type', 'text/html')],
                        'body': f'<a href="{authority}{plan}">Plan</a>',
                    }
                    self.assert_sanitized_failure(fixture, 'Malformed anchor target')
                    self.assertEqual(len(fixture.requests), 1)
            fixture.reset('closed')
            fixture.page_overrides[PAGES[0]] = {
                'status': 200, 'headers': [('Content-Type', 'text/html')],
                'body': (
                    f'<a href="{fixture.base_url}/en/places?q=a%20b">Local</a>'
                    f'<a href="https://other.invalid{plan}">External</a>'
                    '<a href="../places">Relative</a>'
                ),
            }
            self.assertEqual(len(run_verify(fixture, 'closed')['checks']), CHECK_COUNT)

    def test_journey_flow_requires_disabled_endpoint_rejection(self):
        with LoopbackFixture() as fixture:
            for status, body, failure in (
                (204, b'', 'Journey flow endpoint is not disabled'),
                (403, b'{"ok":false,"code":"FORBIDDEN"}', 'Journey flow endpoint is not disabled'),
                (404, b'{"ok":true,"code":"NOT_FOUND"}', 'Journey flow denial response is invalid'),
                (404, b'{"ok":false,"code":"private-code"}', 'Journey flow denial response is invalid'),
                (404, b'private-body', 'Journey flow denial response is invalid'),
            ):
                with self.subTest(status=status, body=body):
                    fixture.reset('pilot')
                    fixture.flow_status = status
                    fixture.flow_body = body
                    self.assert_sanitized_failure(fixture, failure)
            fixture.reset('closed')
            fixture.flow_headers.append(('Set-Cookie', 'grant=private-cookie'))
            self.assert_sanitized_failure(fixture, 'Journey flow denial set a cookie')

    def test_response_encoding_media_type_and_framing_fail_closed(self):
        with LoopbackFixture() as fixture:
            with self.subTest(label='gzip-encoded-contextual-page'):
                fixture.reset('closed')
                page = (
                    fixture.clean_page()
                    + '<a href="/en/workroom/plan?planSource=city&amp;cityId=Q8646">Plan</a>'
                ).encode('utf-8')
                fixture.page_overrides[PAGES[-1]] = {
                    'status': 200,
                    'headers': [
                        ('Content-Type', 'text/html; charset=utf-8'),
                        ('Content-Encoding', 'gzip'),
                    ],
                    'body': gzip.compress(page),
                }
                self.assert_fails(fixture, 'closed')

            for media_type in ('application/x-text/html', 'text/htmlx'):
                with self.subTest(label='invalid-html-media-type', media_type=media_type):
                    fixture.reset('closed')
                    fixture.page_overrides[PAGES[0]] = {
                        'status': 200,
                        'headers': [('Content-Type', media_type)],
                        'body': fixture.clean_page(),
                    }
                    self.assert_fails(fixture, 'closed')

            with self.subTest(label='invalid-json-media-type'):
                fixture.reset('closed')
                fixture.consent_headers = [
                    ('Content-Type', 'application/jsonx'),
                    ('Cache-Control', 'private, no-store'),
                ]
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='truncated-content-length'):
                fixture.reset('closed')
                page = fixture.clean_page().encode('utf-8')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 200,
                    'headers': [
                        ('Content-Type', 'text/html; charset=utf-8'),
                        ('Content-Length', str(len(page) + 12)),
                    ],
                    'body': page,
                }
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='vary-assignment-is-not-a-field-name'):
                fixture.reset('closed')
                fixture.shelf_headers = [
                    ('Content-Type', 'application/json'),
                    ('Cache-Control', 'private, no-store'),
                    ('Vary', 'Cookie=ignored'),
                ]
                self.assert_fails(fixture, 'closed')

            contextual_page = (
                fixture.clean_page()
                + '<a href="/en/workroom/plan?planSource=city&amp;cityId=Q8646">Plan</a>'
            )
            with self.subTest(label='utf-16-contextual-page-with-charset'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[-1]] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-16')],
                    'body': contextual_page.encode('utf-16'),
                }
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='utf-16-contextual-page-with-bom'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[-1]] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html')],
                    'body': contextual_page.encode('utf-16'),
                }
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='utf-16-clean-page-is-valid'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-16')],
                    'body': fixture.clean_page().encode('utf-16'),
                }
                report = run_verify(fixture, 'closed')
                self.assertEqual(len(report['checks']), CHECK_COUNT)
                self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))

            with self.subTest(label='utf-8-bom-overrides-conflicting-charset'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[-1]] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-16le')],
                    'body': (contextual_page + ' ').encode('utf-8-sig'),
                }
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='utf-8-bom-conflicting-clean-page-is-valid'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-16le')],
                    'body': fixture.clean_page().encode('utf-8-sig'),
                }
                report = run_verify(fixture, 'closed')
                self.assertEqual(len(report['checks']), CHECK_COUNT)
                self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))

            with self.subTest(label='chunked-header-whitespace-with-split-anchor'):
                fixture.reset('closed')
                full_page = (
                    fixture.clean_page()
                    + '<a href="/en/workroom/plan?planSource=city&amp;cityId=Q8646">Plan</a>'
                ).encode('utf-8')
                split = full_page.rindex(b'<a href="/en/workroom/plan') + 5
                first, second = full_page[:split], full_page[split:]
                wire_body = (
                    f'{len(first):X}\r\n'.encode('ascii') + first + b'\r\n'
                    + f'{len(second):X}\r\n'.encode('ascii') + second + b'\r\n'
                    + b'0\r\n\r\n'
                )
                fixture.page_overrides[PAGES[-1]] = {
                    'status': 200,
                    'headers': [
                        ('Content-Type', 'text/html; charset=utf-8'),
                        ('Transfer-Encoding', 'chunked '),
                    ],
                    'raw_body': True,
                    'body': wire_body,
                }
                self.assert_fails(fixture, 'closed')

            with self.subTest(label='chunked-page-is-valid'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 200,
                    'headers': [
                        ('Content-Type', 'text/html; charset=utf-8'),
                        ('Transfer-Encoding', 'Chunked'),
                    ],
                    'body': fixture.clean_page(),
                }
                report = run_verify(fixture, 'closed')
                self.assertEqual(len(report['checks']), CHECK_COUNT)
                self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))

    def test_foreign_redirect_and_unapproved_origin_fail_without_following(self):
        with LoopbackFixture() as foreign, LoopbackFixture() as fixture:
            with self.subTest(label='foreign-absolute-redirect'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [('Location', foreign.base_url + PAGES[0])],
                    'body': b'',
                }
                message = self.assert_fails(fixture, 'closed')
                self.assertEqual(foreign.requests, [])
                self.assertEqual(len(fixture.requests), 1)
                self.assertNotIn(foreign.base_url, message)

            with self.subTest(label='foreign-scheme-relative-redirect'):
                foreign.reset('closed')
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 307,
                    'headers': [('Location', '//' + foreign.base_url.split('//', 1)[1] + PAGES[0])],
                    'body': b'',
                }
                self.assert_fails(fixture, 'closed')
                self.assertEqual(foreign.requests, [])
                self.assertEqual(len(fixture.requests), 1)

            with self.subTest(label='redirect-with-credentials'):
                fixture.reset('closed')
                port = fixture.server.server_port
                authority = 'fixture-user' + ':' + 'fixture-password' + '@'
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [
                        ('Location', f'http://{authority}127.0.0.1:{port}{PAGES[0]}'),
                    ],
                    'body': b'',
                }
                message = self.assert_fails(fixture, 'closed')
                self.assertEqual(len(fixture.requests), 1)
                self.assertNotIn('fixture-user', message)
                self.assertNotIn('fixture-password', message)

            with self.subTest(label='malformed-redirect'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [('Location', 'http://[::1')],
                    'body': b'',
                }
                message = self.assert_fails(fixture, 'closed')
                self.assertEqual(len(fixture.requests), 1)
                self.assertNotIn('[::1', message)

            with self.subTest(label='same-origin-redirect-followed'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 302,
                    'headers': [('Location', PAGES[3])],
                    'body': b'',
                }
                report = run_verify(fixture, 'closed')
                self.assertTrue(all(check['result'] == 'PASS' for check in report['checks']))
                self.assertGreater(len(fixture.requests), CHECK_COUNT)

            with self.subTest(label='oversized-response'):
                fixture.reset('closed')
                fixture.page_overrides[PAGES[0]] = {
                    'status': 200,
                    'headers': [('Content-Type', 'text/html; charset=utf-8')],
                    'body': b'x' * (4 * 1024 * 1024 + 1),
                }
                self.assert_fails(fixture, 'closed')
                self.assertEqual(len(fixture.requests), 1)

            bad_targets = (
                (fixture.base_url + '/extra', True),
                (fixture.base_url + '?query=marker', True),
                (fixture.base_url + '#fragment', True),
                (fixture.base_url + '//', True),
                (fixture.base_url.replace(
                    'http://',
                    'http://' + 'fixture-user' + ':' + 'fixture-password' + '@',
                ), True),
                (fixture.base_url.replace('http://', 'https://'), True),
                (fixture.base_url, False),
                ('http://127.0.0.1:1024', True),
                (f'http://localhost:{fixture.server.server_port}', True),
                ('http://127.0.0.1:not-a-port', True),
                ('', True),
            )
            for base_url, allow_loopback in bad_targets:
                with self.subTest(label='unapproved-origin', base_url=base_url):
                    fixture.reset('closed')
                    message = self.assert_fails(
                        fixture,
                        'closed',
                        base_url=base_url,
                        allow_loopback=allow_loopback,
                    )
                    self.assertEqual(fixture.requests, [])
                    self.assertNotIn('fixture-user', message)
                    self.assertNotIn('fixture-password', message)

            for state in ('public', 'CLOSED', ''):
                with self.subTest(label='invalid-state', state=state):
                    fixture.reset('closed')
                    self.assert_fails(fixture, state)
                    self.assertEqual(fixture.requests, [])

    def test_report_contains_no_response_body_cookie_or_credentials(self):
        body_marker = 'private-body-marker'
        header_marker = 'private-header-marker'
        cookie_marker = 'private-cookie-marker'
        credential_user = 'fixture-user'
        credential_password = 'fixture-password'
        with LoopbackFixture() as fixture:
            fixture.reset('closed')
            fixture.page_overrides[PAGES[0]] = {
                'status': 200,
                'headers': [
                    ('Content-Type', 'text/html; charset=utf-8'),
                    ('X-Fixture-Private', header_marker),
                ],
                'body': (
                    '<html><body><a href="/en/places">Places</a>'
                    f'<script>window.private="{body_marker}";</script></body></html>'
                ),
            }
            fixture.shelf_body = json.dumps({
                'ok': False,
                'code': 'FORBIDDEN',
                'private': body_marker,
            }).encode('utf-8')
            fixture.shelf_headers = [
                ('Content-Type', 'application/json'),
                ('cache-control', 'private, no-store'),
                ('vary', 'Cookie'),
                ('X-Fixture-Private', header_marker),
            ]
            fixture.consent_body = json.dumps({
                'ok': False,
                'code': 'FORBIDDEN',
                'private': body_marker,
            }).encode('utf-8')
            fixture.consent_headers = [
                ('Content-Type', 'application/json'),
                ('X-Fixture-Private', header_marker),
            ]

            code, output = invoke_main([
                '--base-url', fixture.base_url,
                '--allow-loopback',
                '--state', 'closed',
            ])
            self.assertEqual(code, 0)
            report = json.loads(output)
            self.assertEqual(
                set(report),
                {'status', 'state', 'observedAt', 'scope', 'checks'},
            )
            self.assertEqual(report['status'], 'PASS')
            self.assertEqual(report['state'], 'closed')
            self.assertIsNotNone(datetime.datetime.fromisoformat(report['observedAt']).tzinfo)
            self.assertIsInstance(report['scope'], str)
            self.assertTrue(report['scope'])
            self.assertEqual(len(report['checks']), CHECK_COUNT)
            for marker in (body_marker, header_marker, cookie_marker, 'private-id', 'requestId'):
                self.assertNotIn(marker, output)

            fixture.reset('closed')
            fixture.consent_status = 200
            fixture.consent_body = json.dumps({
                'ok': True,
                'private': body_marker,
            }).encode('utf-8')
            fixture.consent_headers = [
                ('Content-Type', 'application/json'),
                ('SeT-CoOkIe', f'session={cookie_marker}'),
                ('X-Fixture-Private', header_marker),
            ]
            code, output = invoke_main([
                '--base-url', fixture.base_url,
                '--allow-loopback',
                '--state', 'closed',
            ])
            self.assertEqual(code, 1)
            report = json.loads(output)
            self.assertEqual(report['status'], 'FAIL')
            self.assertEqual(report['state'], 'closed')
            self.assertEqual(len(report['checks']), 9)
            for marker in (body_marker, header_marker, cookie_marker, 'requestId'):
                self.assertNotIn(marker, output)

            requests_before = len(fixture.requests)
            authority = credential_user + ':' + credential_password + '@'
            credentialed_url = (
                f'http://{authority}127.0.0.1:{fixture.server.server_port}'
            )
            code, output = invoke_main([
                '--base-url', credentialed_url,
                '--allow-loopback',
                '--state', 'closed',
            ])
            self.assertEqual(code, 1)
            report = json.loads(output)
            self.assertEqual(report['status'], 'FAIL')
            self.assertEqual(len(fixture.requests), requests_before)
            self.assertNotIn(credential_user, output)
            self.assertNotIn(credential_password, output)
            self.assertNotIn('requestId', output)

            code, output = invoke_main([
                '--base-url', fixture.base_url,
                '--allow-loopback',
                '--state', 'public',
            ])
            self.assertEqual(code, 1)
            report = json.loads(output)
            self.assertEqual(report['status'], 'FAIL')
            self.assertEqual(len(fixture.requests), requests_before)
            self.assertNotIn(body_marker, output)

            stderr = io.StringIO()
            argument_marker = 'private-argument-marker'
            code, output = invoke_main([
                '--unexpected-option', argument_marker,
                '--base-url', fixture.base_url,
                '--allow-loopback',
                '--state', 'closed',
            ], stderr=stderr)
            self.assertEqual(code, 1)
            self.assertEqual(stderr.getvalue(), '')
            report = json.loads(output)
            self.assertEqual(report['status'], 'FAIL')
            self.assertEqual(report['state'], 'INVALID')
            self.assertEqual(report['checks'], [])
            self.assertIsInstance(report.get('failure'), str)
            self.assertNotIn(argument_marker, output)
            self.assertEqual(len(fixture.requests), requests_before)

            stderr = io.StringIO()
            code, output = invoke_main([
                '--base-url', fixture.base_url,
                '--allow-loopback',
            ], stderr=stderr)
            self.assertEqual(code, 1)
            self.assertEqual(stderr.getvalue(), '')
            report = json.loads(output)
            self.assertEqual(report['status'], 'FAIL')
            self.assertEqual(report['state'], 'INVALID')
            self.assertEqual(len(fixture.requests), requests_before)


if __name__ == '__main__':
    unittest.main()
