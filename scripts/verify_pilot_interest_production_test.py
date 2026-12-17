"""Owned loopback HTTP fixtures for the dormant pilot-interest boundary verifier."""
import json
import subprocess
import sys
import threading
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


VERIFIER = Path(__file__).with_name('verify-pilot-interest-production.py')
API_PATHS = (
    ('GET', '/api/pilot-interest'),
    ('POST', '/api/pilot-interest'),
    ('GET', '/api/ops/pilot-interest'),
)


class Fixture:
    def __init__(self, state='preprovisioned'):
        self.state = state
        self.seen = []
        self.routes = {}
        for path in ('/en/pilot-interest', '/zh-HK/pilot-interest'):
            self.routes[('GET', path)] = (404, {'Content-Type': 'text/html'}, b'not found')
        for path in ('/en', '/zh-HK'):
            self.routes[('GET', path)] = (
                200,
                {'Content-Type': 'text/html; charset=utf-8'},
                b'<html><body><a href="/en/trips">Trips</a></body></html>',
            )
        self.routes[('GET', '/sitemap.xml')] = (
            200,
            {'Content-Type': 'application/xml; charset=utf-8'},
            b'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            b'<url><loc>https://kinnso-os.vercel.app/en</loc></url></urlset>',
        )
        for method, path in API_PATHS:
            self.routes[(method, path)] = self.api_response()

    def api_response(self):
        if self.state == 'preprovisioned':
            return 404, {'Content-Type': 'text/html'}, b'not found'
        return (
            401,
            {'Content-Type': 'application/json', 'Cache-Control': 'private, no-store'},
            json.dumps({
                'ok': False,
                'code': 'AUTH_REQUIRED',
                'retryable': False,
                'requestId': '00000000-0000-4000-8000-000000000000',
            }).encode('utf-8'),
        )

    def respond(self, method, path):
        self.seen.append((method, path))
        return self.routes.get((method, path), (404, {'Content-Type': 'text/html'}, b'not found'))


@contextmanager
def serving(fixture):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.reply('GET')

        def do_POST(self):
            length = int(self.headers.get('Content-Length', '0'))
            if length:
                self.rfile.read(length)
            self.reply('POST')

        def reply(self, method):
            status, headers, body = fixture.respond(method, self.path)
            self.send_response(status)
            for name, value in headers.items():
                self.send_header(name, value)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{server.server_port}'
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def run_verify(fixture, state=None, *extra):
    with serving(fixture) as base:
        completed = subprocess.run(
            [
                sys.executable,
                str(VERIFIER),
                '--base-url',
                base,
                '--state',
                state or fixture.state,
                '--allow-loopback',
                *extra,
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
    return completed.returncode, json.loads(completed.stdout)


class DormantPilotInterestVerifierTests(unittest.TestCase):
    def test_preprovisioned_and_disabled_states_pass(self):
        for state in ('preprovisioned', 'disabled'):
            with self.subTest(state=state):
                fixture = Fixture(state)
                code, report = run_verify(fixture)
                self.assertEqual(code, 0, report)
                self.assertEqual(report['status'], 'PASS')
                self.assertEqual(len(report['checks']), 8)
                self.assertIn(('POST', '/api/pilot-interest'), fixture.seen)

    def test_public_interest_page_must_remain_404(self):
        fixture = Fixture('disabled')
        fixture.routes[('GET', '/en/pilot-interest')] = (
            200,
            {'Content-Type': 'text/html; charset=utf-8'},
            b'<html></html>',
        )
        code, report = run_verify(fixture)
        self.assertEqual(code, 1)
        self.assertEqual(report['failure'], 'Dormant pilot-interest page is not unavailable')

    def test_homepages_must_not_link_to_interest(self):
        fixture = Fixture('preprovisioned')
        fixture.routes[('GET', '/zh-HK')] = (
            200,
            {'Content-Type': 'text/html; charset=utf-8'},
            b'<html><body><a href="/zh-HK/pilot-interest">Interest</a></body></html>',
        )
        code, report = run_verify(fixture)
        self.assertEqual(code, 1)
        self.assertEqual(report['failure'], 'Homepage links to pilot interest')

    def test_sitemap_must_exclude_interest(self):
        fixture = Fixture('preprovisioned')
        fixture.routes[('GET', '/sitemap.xml')] = (
            200,
            {'Content-Type': 'application/xml; charset=utf-8'},
            b'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            b'<url><loc>https://kinnso-os.vercel.app/en/pilot-interest</loc></url></urlset>',
        )
        code, report = run_verify(fixture)
        self.assertEqual(code, 1)
        self.assertEqual(report['failure'], 'Sitemap includes pilot interest')

    def test_disabled_api_requires_auth_without_cookie_or_cache_gap(self):
        cases = (
            (
                {'Set-Cookie': 'unexpected=1'},
                'Signed-out interest API issued a cookie',
            ),
            (
                {'Content-Type': 'application/json', 'Cache-Control': 'private'},
                'Interest API cache fence is missing',
            ),
            (
                {'Content-Type': 'application/json', 'Cache-Control': 'private, no-store'},
                'Signed-out interest API response is invalid',
            ),
        )
        for headers, failure in cases:
            with self.subTest(failure=failure):
                fixture = Fixture('disabled')
                fixture.routes[('GET', '/api/pilot-interest')] = (
                    401,
                    headers,
                    json.dumps({'ok': False, 'code': 'FORBIDDEN'}).encode('utf-8'),
                )
                code, report = run_verify(fixture)
                self.assertEqual(code, 1)
                self.assertEqual(report['failure'], failure)

    def test_disabled_api_status_must_be_401(self):
        fixture = Fixture('disabled')
        _status, headers, body = fixture.api_response()
        fixture.routes[('GET', '/api/pilot-interest')] = (503, headers, body)
        code, report = run_verify(fixture)
        self.assertEqual(code, 1)
        self.assertEqual(report['failure'], 'Signed-out interest API status mismatch')

    def test_unapproved_target_is_rejected(self):
        completed = subprocess.run(
            [
                sys.executable,
                str(VERIFIER),
                '--base-url',
                'https://example.invalid',
                '--state',
                'disabled',
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(completed.returncode, 1)
        report = json.loads(completed.stdout)
        self.assertEqual(report['status'], 'FAIL')
        self.assertEqual(report['failure'], 'Unapproved target')


if __name__ == '__main__':
    unittest.main()
