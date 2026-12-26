# Codex start · KinnsoOS Sprint 1

Run in the existing KinnsoOS development environment. The text below is the implementation request.

~~~text
Implement the adopted-trip voucher MVP for YNWAforever/KinnsoOS, Sprint 1 only.
Deliver working code, database migrations, tests and a Sprint 2 handover.

Locate the existing codex/adopted-trip-voucher worktree with git worktree list.
Resume it if available. Inspect its branch, HEAD, status and any work already underway.
Do not overwrite or duplicate another session's changes. If no such work exists,
use a clean isolated development worktree from the reviewed application baseline.
Do not implement on the documentation branch or use a dirty main checkout.

Read the documentation branch docs/sprint-1-adopted-trip-voucher.
If necessary, fetch that branch and use git show to inspect its files without changing
the development checkout. Record its exact SHA. Compare the application baseline
923f3f75178df5f8c2fb54ff86d6668772f8f98d with the actual development HEAD.

Read in order
1. docs/implementation/adopted-trip-voucher/sprint-1/README.md
2. docs/superpowers/plans/2026-12-26-adopted-trip-voucher.md, Tasks 1–3
3. ACCEPTANCE.md, scenarios.json and SPRINT_2_HANDOFF_TEMPLATE.md in the pack.
Follow repository instructions, the installed Next.js guides and docs/DEVELOPMENT.md.

Start with the two-traveller last-unit race and a response lost after commit.
Implement versioned offer approvals and funding reservation, server-derived
adoption eligibility, atomic claim, owner wallet, cross-device recovery and
code rotation. Reuse Journeys, Web and Supabase. Cover English and zh-HK.

Use only synthetic fixtures and a verified disposable local target.
Keep flags off by default. Block pilot redemption even through legacy RPCs.
No live pilot, settlement, budget debit, checkout, payout, provider calls,
hosted migrations, deployment, merge or push. Leave ordinary offers working.

Continue through all three tasks and fix failures within scope. If a connected
test is blocked, preserve the isolation checks and complete independent work.
Report changed files, baseline and final revision, exact tests and results,
redacted transaction counts, rollback and outstanding risks. Separate verified
behaviour from unrun checks. Stop at the Sprint 1 acceptance boundary.
~~~

## Read the pack without switching branches

Run from the repository root after verifying that `origin` is `YNWAforever/KinnsoOS`. These commands fetch the handover and print its index. They do not change the checked-out files.

~~~sh
git worktree list
git fetch origin refs/heads/docs/sprint-1-adopted-trip-voucher
git rev-parse FETCH_HEAD
git show FETCH_HEAD:docs/implementation/adopted-trip-voucher/sprint-1/README.md
git show FETCH_HEAD:docs/superpowers/plans/2026-12-26-adopted-trip-voucher.md
~~~

Pin the printed SHA for subsequent `git show` reads because a later fetch can replace `FETCH_HEAD`. Read the remaining files the same way. Preserve any local plan and any work in progress. No docs merge is needed to start.
