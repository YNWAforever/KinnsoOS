"""Source-only merge hold: no network, secrets, provider or database access."""
from pathlib import Path
import json
import unittest

ROOT = Path(__file__).resolve().parents[1]
BRANCHES = ['main', 'dependabot/github_actions/actions/setup-node-7.1.0', 'codex/audit-entry-recovery-20261022', 'codex/mobile-saved-entry-20261020', 'codex/pd-public-entry-20261022', 'codex/pd-pilot-workflows-20261022', 'codex/pd-policy-staging-preparation-20261023', 'codex/pd05-pd13-workflow-completion-20261023', 'codex/pd06-durable-share-recovery-20261023', 'codex/pd05-pd13-a0-followup-20261023', 'codex/pd16-pd17-a0-rehearsal-20261024', 'codex/docs-core-flow-tests-20261025', 'codex/phase-b-hps-synthetic-prep-20261027', 'codex/aud-09-10-lint-deps', 'codex/homepage-trip-planning-20261104', 'codex/single-site-integration-20261212', 'codex/localized-legacy-pages', 'codex/picks-and-retirement-readiness', 'codex/agent-ready-picks', 'codex/agent-import-readiness', 'codex/worldwide-places-owners', 'codex/places-and-editorial-archive', 'codex/global-places-editorial-sync', 'codex/editorial-feed', 'codex/search-console-sitemap-access', 'codex/discovery-performance', 'codex/editorial-guide-starters', 'codex/native-article-library', 'codex/primary-publisher-prep', 'codex/journeys-newsroom', 'codex/journeys-discovery-20261214']
BRANCHES.extend([
    'docs/commerce-stage-11-staging-plan',
    'docs/commerce-stages-0-10',
    'docs/commerce-stage-11-verification-updates',
])
CONFIGS = ['vercel.json', 'apps/journeys/vercel.json', 'apps/web/vercel.json']

AGENT_RELEASE_GUIDE = 'docs/operations/agent-ready-picks.md'
AGENT_SKILLS = {kind: f'apps/journeys/public/skills/kinnso-{kind}/SKILL.md'
                for kind in ('guide', 'trip')}


class GitDeploymentHoldTests(unittest.TestCase):
    def test_merge_and_exact_review_branches_cannot_trigger_git_deployments(self):
        for name in CONFIGS:
            with self.subTest(config=name):
                config = json.loads((ROOT / name).read_text(encoding='utf-8'))
                enabled = config.get('git', {}).get('deploymentEnabled')
                self.assertIsInstance(enabled, dict)
                self.assertEqual(set(enabled), set(BRANCHES))
                for branch in BRANCHES:
                    self.assertIs(enabled[branch], False, f'{name}: {branch}')

    def test_hold_keeps_build_and_existing_schedules(self):
        journeys = json.loads((ROOT / CONFIGS[1]).read_text(encoding='utf-8'))
        self.assertEqual(journeys['buildCommand'], 'npm run build')
        self.assertEqual(journeys['installCommand'], 'npx --yes pnpm@11.6.0 install --frozen-lockfile')
        self.assertEqual(journeys['crons'], [
            {'path': '/api/cron/health-alert', 'schedule': '*/15 * * * *'},
            {'path': '/api/cron/email-outbox', 'schedule': '*/15 * * * *'}])
        root = json.loads((ROOT / CONFIGS[0]).read_text(encoding='utf-8'))
        self.assertFalse(root.get('crons'))
        web = json.loads((ROOT / CONFIGS[2]).read_text(encoding='utf-8'))
        self.assertEqual(web['framework'], 'nextjs')
        self.assertEqual(web['regions'], ['hkg1'])
        self.assertEqual(web['crons'], [
            {'path': '/api/cron/travelpayouts-sync', 'schedule': '0 3 * * *'},
            {'path': '/api/cron/traveller-analytics-retention', 'schedule': '0 4 * * *'}])

    def test_hold_inputs_are_explicit_source_manifest_members(self):
        manifest = json.loads((ROOT / 'docs/implementation/PR_INTEGRATION_SOURCE_MANIFEST.json').read_text(encoding='utf-8'))
        app_manifest = 'apps/journeys/scripts/source-manifest.json'
        for name in [
            *CONFIGS, 'scripts/git_deployment_hold_test.py',
            'docs/implementation/PR_INTEGRATION_SOURCE_MANIFEST.json', app_manifest,
            AGENT_RELEASE_GUIDE, *AGENT_SKILLS.values(),
        ]:
            with self.subTest(input=name):
                self.assertIn(name, manifest['files'])
                self.assertTrue((ROOT / name).is_file(), name)
        app = json.loads((ROOT / app_manifest).read_text(encoding='utf-8'))
        self.assertIn('vercel.json', app['files'])


class AgentReleaseGuideTests(unittest.TestCase):
    def setUp(self):
        self.guide = (ROOT / AGENT_RELEASE_GUIDE).read_text(encoding='utf-8')

    def test_delivery_retry_stays_on_the_original_grant(self):
        instructions = {'operator guide': self.guide}
        for kind, path in AGENT_SKILLS.items():
            instructions[kind] = (ROOT / path).read_text(encoding='utf-8')
        for name, document in instructions.items():
            with self.subTest(document=name):
                text = ' '.join(document.split())
                self.assertIn('original valid key, the same request ID and identical draft contents', text)
                self.assertIn('check the inbox before resubmitting with another grant', text)

    def test_site_origin_is_verified_in_the_browser_rehearsal(self):
        activation = self.guide.split('## Activation, disable and rollback', 1)[1].split('## ', 1)[0]
        self.assertIn('KINNSO_SITE_URL', activation)
        self.assertIn('browser origin used for rehearsal', ' '.join(activation.split()))

    def test_withdrawal_is_applied_to_the_serving_deployment(self):
        withdrawal = self.guide.split('KINNSO_AGENT_WITHDRAWALS', 1)[1].split('\n\n', 1)[0]
        text = ' '.join(withdrawal.split())
        self.assertIn('restart or redeploy', text)
        self.assertIn('active deployment', text)
        self.assertIn('both public transports', text)


if __name__ == '__main__':
    unittest.main()
