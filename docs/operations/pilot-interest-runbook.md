# Voluntary pilot interest operations

## Disabled default and configuration

Keep `pilotInterest` absent from production capabilities. When dormant, the public page returns 404, account-center discovery is hidden, and join and update requests are refused. Existing users can still withdraw their own interest through authenticated account status, including when notice configuration is invalid.

When approved for use, `KINNSO_PILOT_INTEREST_NOTICE_VERSION` must match a reviewed bilingual notice in the notice module with a valid digest. Versions prefixed with `draft-` can resolve only in non-production test environments and never resolve in production.

## Dormant release order

The application may be deployed before the additive interest schema exists. While `pilotInterest` is absent, a signed-in account center may still probe the private status endpoint so an existing interested user can withdraw. If that optional read fails or the status function has not been provisioned yet, the account center hides the pilot-interest card and keeps the ordinary account features available. The honest unavailable or retry state is shown only on the public interest page or when the capability is enabled, so an unprovisioned optional feature cannot turn an ordinary account page into an error screen.

Before an authorized dormant deployment, record the current closed state from the repository root:

```powershell
python scripts/verify-pilot-interest-production.py --state preprovisioned
```

Apply the additive database migration only with the separate owner approval required for hosted schema changes. After any authorized dormant deployment, verify the public pages still return 404, signed-out interest API requests are denied with `401 AUTH_REQUIRED` and no cookie, homepages do not link to the interest route, and the sitemap excludes it:

```powershell
python scripts/verify-pilot-interest-production.py --state disabled
```

Keep the production pilot and v2 tracking checks closed. Signup remains disabled until the separate launch approval in Launch gates.

## Preview QA

Use a protected preview, a preview-only `<PREVIEW_NOTICE_VERSION>`, and dedicated internal accounts. Verify explicit opt-in, notice renewal, and authenticated withdrawal with the capability disabled and with invalid notice configuration. Check that disabling also hides discovery and refuses joins and updates.

Use a distinct approved notice version for production. The production roster and total filter by the active production notice, excluding internal QA opt-ins recorded against the preview notice. Never reuse the preview version in production or copy preview rows into production reporting. Internal QA supplies no real-traveller counts or demand evidence.

## Launch gates

- Obtain `<PRIVACY_OWNER>` approval for bilingual text, `<APPROVED_NOTICE_VERSION>`, and `<APPROVED_NOTICE_DIGEST>`. Confirm the notice explains that interest is separate from pilot participation and discloses the minimal withdrawal record. Approve its retention and document why it is kept to prevent stale requests from restoring withdrawn interest.
- Obtain `<CONTACT_PROCESS_OWNER>` approval for `<APPROVED_CONTACT_CHANNEL>`, `<APPROVED_SENDER>`, and Operations handling, including checking current interest and honoring withdrawal.
- Keep production dormant until these prerequisites are satisfied. Hosted migration and production enablement each require separate explicit owner approval. Before an approved enablement, verify the target environment, approved version and digest, preview QA outcome, and rollback readiness.

## Read-only roster

Only active Operations staff may read the minimal roster through the authorized Operations interface. The roster and current total include only current interest for the active approved notice. Withdrawn and stale records are excluded. Before any separately authorized contact, check current interest and use the approved channel and sender. Honor withdrawals. Do not export the roster or use it for marketing automation. Interest never triggers automatic contact, enrollment, or invitations, and grants no pilot or preview access.

## Notice changes

Have the privacy owner approve revised bilingual text, a new version, and its digest. Release the reviewed notice with matching version configuration through the approved release process. Verify that old interest appears as stale, the roster filters to the new active notice, and a submission based on the old displayed notice is refused. Require a fresh explicit opt-in after the user reviews the new notice. Keep authenticated withdrawal available for both current and stale interest.

## Disable and recover

With authorization for the production change, remove `pilotInterest` from production capabilities and redeploy. Verify the public page returns 404, discovery is hidden, and new opt-ins and updates are refused. Verify that users with existing interest can still withdraw through authenticated account status, including with invalid notice configuration. Keep existing rows private and preserve the minimal withdrawal record. Resume only after correction, repeat preview checks, and separate approval to re-enable production.
