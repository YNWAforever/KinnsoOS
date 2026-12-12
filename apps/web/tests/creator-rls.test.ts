import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'

// -------------------------------------------------------------------
// Self-skip when service_role key is absent (local runs without the
// key exported). Mirrors rpc.test.ts skip pattern.
// -------------------------------------------------------------------
const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const d = svcKey ? describe : describe.skip

// Two clients: anon (no auth) and service_role (admin, bypasses RLS)
const anon = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!)
const svc  = createClient(process.env.SUPABASE_URL!, svcKey ?? 'missing')

// Test identity — email must not collide with seed.sql or any persistent fixture
const TEST_EMAIL    = `sp2-rls-${randomUUID()}@example.test`
const TEST_PASSWORD = 'Test1234!'

const privateProfile = { bio: 'Travel creator', niches: ['travel'], content_pillars: ['guides'], tone: ['warm'], languages: ['en'] }

let userId = ''

// -------------------------------------------------------------------
d('creator schema RLS', () => {
  // ── Setup: create an auth user (triggers handle_new_user → creators row) ──
  beforeAll(async () => {
    const { data, error } = await svc.auth.admin.createUser({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      email_confirm: true,
    })
    expect(error, `createUser failed: ${error?.message}`).toBeNull()
    userId = data.user!.id
  })

  // ── Teardown: delete the auth user (cascades to all creator_* rows) ──
  afterAll(async () => {
    if (userId) {
      await svc.auth.admin.deleteUser(userId)
    }
  })

  // ────────────────────────────────────────────────────────────────────
  // 1. Bootstrap trigger creates a creators row on auth user creation
  // ────────────────────────────────────────────────────────────────────
  it('handle_new_user trigger creates a creators row on sign-up', async () => {
    const { data, error } = await svc
      .from('creators')
      .select('id, status')
      .eq('id', userId)
      .single()

    expect(error).toBeNull()
    expect(data).not.toBeNull()
    expect(data!.id).toBe(userId)
    expect(data!.status).toBe('onboarding')
  })

  // ────────────────────────────────────────────────────────────────────
  // 2. Anon cannot read the private onboarding creator or private creator tables
  // ────────────────────────────────────────────────────────────────────
  it('anon cannot read the private onboarding creator', async () => {
    const { data, error } = await anon.from('creators').select('id').eq('id', userId)
    // Published public profiles are intentionally anon-readable. The newly
    // created onboarding row must still be filtered by RLS.
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('anon cannot read creator_social_handles', async () => {
    const { data, error } = await anon.from('creator_social_handles').select('id')
    expect(error === null ? (data ?? []).length === 0 : /permission denied|42501/i.test(error.message)).toBe(true)
  })

  it('anon cannot read creator_scan_jobs', async () => {
    const { data, error } = await anon.from('creator_scan_jobs').select('id')
    expect(error === null ? (data ?? []).length === 0 : /permission denied|42501/i.test(error.message)).toBe(true)
  })

  it('anon cannot read creator_dna', async () => {
    const { data, error } = await anon.from('creator_dna').select('id')
    expect(error === null ? (data ?? []).length === 0 : /permission denied|42501/i.test(error.message)).toBe(true)
  })

  // ────────────────────────────────────────────────────────────────────
  // 3. Owner (signed-in user) sees only their own rows
  // ────────────────────────────────────────────────────────────────────
  it('owner can read their own creators row', async () => {
    // Sign in as the created user to get a session
    const { data: session, error: signInError } = await anon.auth.signInWithPassword({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    })
    expect(signInError).toBeNull()
    const accessToken = session.session!.access_token

    // Authenticated client using owner's JWT
    const owner = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    })

    const { data, error } = await owner
      .from('creators')
      .select('id, status')
      .eq('id', userId)
      .single()
    expect(error).toBeNull()
    expect(data?.id).toBe(userId)

    // Sign out (cleanup session, not strictly necessary but tidy)
    await anon.auth.signOut()
  })

  it('owner edits their display name through the validated private profile command', async () => {
    const owner = await ownerClient()
    const denied = await owner.from('creators').update({ display_name: 'Direct edit' }).eq('id', userId)
    expect(denied.error?.code).toBe('42501')

    const saved = await savePrivateProfile(owner)
    expect(saved.error).toBeNull()
    const read = await owner.from('creators').select('display_name, public_profile').eq('id', userId).single()
    expect(read.error).toBeNull()
    expect(read.data).toEqual({ display_name: 'SP2 Test Creator', public_profile: null })
    await anon.auth.signOut()
  })

  // ────────────────────────────────────────────────────────────────────
  // 3b. Trust columns: an owner may finish onboarding, but may not moderate
  //     themselves (status out of suspended/banned, or the verified badge).
  // ────────────────────────────────────────────────────────────────────
  async function ownerClient(email = TEST_EMAIL) {
    const { data: session, error } = await anon.auth.signInWithPassword({
      email,
      password: TEST_PASSWORD,
    })
    expect(error).toBeNull()
    return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      global: { headers: { Authorization: `Bearer ${session.session!.access_token}` } },
    })
  }

  function savePrivateProfile(owner: Awaited<ReturnType<typeof ownerClient>>) {
    return owner.rpc('save_kinnso_creator_profile', {
      p_request_id: randomUUID(),
      p_display_name: 'SP2 Test Creator',
      p_handle: `sp2-${userId.slice(0, 12)}`,
      p_profile: privateProfile,
    })
  }

  it('owner can complete saved setup through the command (onboarding → active)', async () => {
    const owner = await ownerClient()
    expect((await savePrivateProfile(owner)).error).toBeNull()
    const denied = await owner.from('creators').update({ status: 'active' }).eq('id', userId)
    expect(denied.error?.code).toBe('42501')

    const completed = await owner.rpc('complete_kinnso_creator_setup', { p_request_id: randomUUID() })
    expect(completed.error).toBeNull()
    const read = await svc.from('creators').select('status, public_profile').eq('id', userId).single()
    expect(read.error).toBeNull()
    expect(read.data).toEqual({ status: 'active', public_profile: null })
    await anon.auth.signOut()
  })

  it('owner cannot award themselves the verified badge', async () => {
    const owner = await ownerClient()

    const { error } = await owner.from('creators').update({ verified: true }).eq('id', userId)
    expect(error).not.toBeNull()

    const { data } = await svc.from('creators').select('verified').eq('id', userId).single()
    expect(data!.verified).toBe(false)
    await anon.auth.signOut()
  })

  it('a suspended owner cannot restore their own status', async () => {
    await svc.from('creators').update({ status: 'suspended' }).eq('id', userId)
    const owner = await ownerClient()

    const { error } = await owner.from('creators').update({ status: 'active' }).eq('id', userId)
    expect(error).not.toBeNull()

    const complete = await owner.rpc('complete_kinnso_creator_setup', { p_request_id: randomUUID() })
    expect(complete.error?.message).toBe('forbidden')
    const { data } = await svc.from('creators').select('status').eq('id', userId).single()
    expect(data!.status).toBe('suspended')

    // Leave the fixture active for any later assertions in this file.
    await svc.from('creators').update({ status: 'active' }).eq('id', userId)
    await anon.auth.signOut()
  })

  // ────────────────────────────────────────────────────────────────────
  // 4. creator_scan_jobs: service_role can insert; owner cannot
  // ────────────────────────────────────────────────────────────────────
  it('service_role can insert a creator_scan_jobs row', async () => {
    const { data, error } = await svc
      .from('creator_scan_jobs')
      .insert({ creator_id: userId, status: 'queued' })
      .select('id, status')
      .single()

    expect(error).toBeNull()
    expect(data).not.toBeNull()
    expect(data!.status).toBe('queued')
  })

  it('owner cannot insert into creator_scan_jobs (no INSERT policy)', async () => {
    const { data: session } = await anon.auth.signInWithPassword({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    })
    const accessToken = session.session!.access_token

    const owner = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    })

    const { error } = await owner
      .from('creator_scan_jobs')
      .insert({ creator_id: userId, status: 'queued' })

    // PostgREST returns 42501 (insufficient_privilege) or a new-row-violates-policy error
    // when there is no INSERT RLS policy and RLS is enabled.
    expect(error).not.toBeNull()

    await anon.auth.signOut()
  })

  it('owner can read their own creator_scan_jobs rows', async () => {
    const { data: session } = await anon.auth.signInWithPassword({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    })
    const accessToken = session.session!.access_token

    const owner = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    })

    // The service_role insert in the previous test created at least one job
    const { data, error } = await owner.from('creator_scan_jobs').select('id, status')
    expect(error).toBeNull()
    expect((data ?? []).length).toBeGreaterThanOrEqual(1)
    expect(data!.every((r) => r.status === 'queued')).toBe(true)

    await anon.auth.signOut()
  })

  // ────────────────────────────────────────────────────────────────────
  // 5. creator_social_handles: owner CRUD works
  // ────────────────────────────────────────────────────────────────────
  it('owner can insert, read, update, and delete a creator_social_handles row', async () => {
    const { data: session } = await anon.auth.signInWithPassword({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    })
    const accessToken = session.session!.access_token

    const owner = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    })

    // INSERT — the bare handle, which is the only form the app ever stores:
    // validateHandle() runs raw input through normalizeHandle(), stripping a
    // leading '@' and reducing a profile URL to its last path segment, and
    // HandlesStep persists that normalized value. handleUrl() adds the '@' back
    // for display, and the scan worker re-adds it when calling YouTube.
    const { data: inserted, error: insertError } = await owner
      .from('creator_social_handles')
      .insert({ creator_id: userId, platform: 'instagram', handle: 'sp2test' })
      .select('id, handle')
      .single()

    expect(insertError).toBeNull()
    expect(inserted).not.toBeNull()
    const handleId = inserted!.id

    // SELECT — should see the row just inserted
    const { data: selected } = await owner
      .from('creator_social_handles')
      .select('id, handle')
      .eq('id', handleId)
      .single()
    expect(selected!.handle).toBe('sp2test')

    // UPDATE
    const { error: updateError } = await owner
      .from('creator_social_handles')
      .update({ handle: 'sp2test_updated' })
      .eq('id', handleId)
    expect(updateError).toBeNull()

    // DELETE
    const { error: deleteError } = await owner
      .from('creator_social_handles')
      .delete()
      .eq('id', handleId)
    expect(deleteError).toBeNull()

    // Confirm deletion
    const { data: afterDelete } = await owner
      .from('creator_social_handles')
      .select('id')
      .eq('id', handleId)
    expect((afterDelete ?? []).length).toBe(0)

    await anon.auth.signOut()
  })

  it('rejects a handle that could be read as a URL or another profile', async () => {
    // The handle is forwarded to RapidAPI as `username_or_url`, a field that
    // accepts a full profile URL — so a stored URL would scan someone else's
    // account. normalizeHandle() strips these client-side, but the browser
    // writes to PostgREST directly, so the constraint is the real boundary.
    const owner = await ownerClient()

    for (const handle of [
      'https://instagram.com/someone-else',
      'instagram.com/someone-else',
      '@sp2test',
      'has space',
      'a'.repeat(31),
      '',
    ]) {
      const { error } = await owner
        .from('creator_social_handles')
        .insert({ creator_id: userId, platform: 'instagram', handle })
        .select('id')
      expect(error, `handle ${JSON.stringify(handle)} should have been rejected`).not.toBeNull()
      expect(error!.code).toBe('23514')
    }

    await anon.auth.signOut()
  })

  describe('reviewed scan publication', () => {
    let reviewId: string
    let reviewer: Awaited<ReturnType<typeof ownerClient>>
    const scanned = {
      ...privateProfile,
      audience: { top_geos: ['HK'], top_locales: ['zh-HK'] },
      platforms: [{ platform: 'instagram', followers: 5000, avg_engagement: 3.2, post_cadence: 'weekly', verified: false }],
    }
    const reviewed = {
      ...scanned, bio: 'My Creator Bio', niches: ['food', 'travel'],
      audience: { top_geos: ['JP', 'HK'], top_locales: ['ja', 'zh-HK'] },
    }

    beforeEach(async () => {
      reviewId = ''
      const email = `sp2-review-${randomUUID()}@example.test`
      const created = await svc.auth.admin.createUser({ email, password: TEST_PASSWORD, email_confirm: true })
      expect(created.error).toBeNull()
      reviewId = created.data.user!.id
      reviewer = await ownerClient(email)
    })

    afterEach(async () => {
      await anon.auth.signOut()
      if (reviewId) await svc.auth.admin.deleteUser(reviewId)
    })

    async function insertScan() {
      const seeded = await svc.from('creator_dna')
        .insert({ creator_id: reviewId, ai_draft: scanned, status: 'draft' }).select('id, status').single()
      expect(seeded.error).toBeNull()
      expect(seeded.data!.status).toBe('draft')
      return seeded.data!.id
    }

    function publish(final: unknown = reviewed, requestId = randomUUID(), creatorId = reviewId) {
      return reviewer.rpc('publish_reviewed_creator_dna', {
        p_creator_id: creatorId, p_request_id: requestId, p_final: final,
      })
    }

    it('publishes reviewed DNA and activates its owner with the R7.7 public platform fields', async () => {
      const dnaId = await insertScan()
      const draft = await reviewer.from('creator_dna').select('ai_draft, final').eq('id', dnaId).single()
      expect(draft.error).toBeNull()
      expect(draft.data).toEqual({ ai_draft: scanned, final: null })
      const direct = await reviewer.from('creator_dna').update({ final: reviewed }).eq('id', dnaId)
      expect(direct.error?.code).toBe('42501')

      const requestId = randomUUID()
      const published = await publish(reviewed, requestId)
      expect(published.error).toBeNull()
      expect(published.data).toEqual({
        creatorId: reviewId, creatorStatus: 'active', dnaStatus: 'published', final: reviewed,
      })
      const dna = await reviewer.from('creator_dna').select('status, ai_draft, final').eq('id', dnaId).single()
      expect(dna.error).toBeNull()
      expect(dna.data).toEqual({ status: 'published', ai_draft: scanned, final: reviewed })
      const creator = await reviewer.from('creators').select('status, verified, is_listed, public_profile').eq('id', reviewId).single()
      expect(creator.error).toBeNull()
      expect(creator.data).toEqual({
        status: 'active', verified: false, is_listed: false,
        public_profile: expect.objectContaining({
          audience_geos: reviewed.audience.top_geos, audience_locales: reviewed.audience.top_locales,
          platforms: [{ platform: 'instagram', verified: false, followers: 5000 }],
        }),
      })

      const replay = await publish(reviewed, requestId)
      expect(replay.error).toBeNull()
      expect(replay.data).toEqual(published.data)
      const conflict = await publish({ ...reviewed, bio: 'Different edit' }, requestId)
      expect(conflict.error?.message).toBe('idempotency_conflict')

      // A later scan changes the next review, but an exact retry can still
      // confirm the independently persisted publication.
      const refreshed = await svc.from('creator_dna').update({
        ai_draft: { ...scanned, platforms: [] },
      }).eq('id', dnaId)
      expect(refreshed.error).toBeNull()
      expect((await publish(reviewed, requestId)).data).toEqual(published.data)
      expect((await publish()).error?.message).toBe('scan_changed')

      // A rescan can reopen the draft. The old receipt must not present it as published.
      const reopened = await svc.from('creator_dna').update({ status: 'draft' }).eq('id', dnaId)
      expect(reopened.error).toBeNull()
      expect((await publish(reviewed, requestId)).error?.message).toBe('publication_unconfirmed')
    })

    it('requires a stored scan before activation and supports an already activated creator reviewing a thin scan', async () => {
      const missing = await publish()
      expect(missing.error?.message).toBe('scan_required')
      const account = await svc.from('creators').select('status').eq('id', reviewId).single()
      expect(account.error).toBeNull()
      expect(account.data?.status).toBe('onboarding')

      const active = await svc.from('creators').update({ status: 'active' }).eq('id', reviewId)
      expect(active.error).toBeNull()
      const thin = { ...privateProfile, bio: '', audience: {}, platforms: [] }
      const scan = await svc.from('creator_dna').insert({ creator_id: reviewId, ai_draft: thin })
      expect(scan.error).toBeNull()
      const published = await publish(thin)
      expect(published.error).toBeNull()
      expect(published.data).toEqual({ creatorId: reviewId, creatorStatus: 'active', dnaStatus: 'published', final: thin })
    })

    it('rejects invalid authored fields and changes to read-only scan signals without publishing', async () => {
      const dnaId = await insertScan()
      const signal = scanned.platforms[0]
      for (const [field, change] of Object.entries({
        bio: { bio: 'a'.repeat(4001) },
        audienceValue: { audience: { top_geos: [42] } },
        audienceLength: { audience: { top_locales: Array(21).fill('en') } },
        unknownAudience: { audience: { paid: true } },
        source: { source: 'manual' },
        followers: { platforms: [{ ...signal, followers: signal.followers + 1 }] },
        verification: { platforms: [{ ...signal, verified: true }] },
      })) {
        const denied = await publish({ ...reviewed, ...change })
        expect(denied.error, field).not.toBeNull()
      }
      const draft = await reviewer.from('creator_dna').select('status, final').eq('id', dnaId).single()
      expect(draft.error).toBeNull()
      expect(draft.data).toEqual({ status: 'draft', final: null })
      const account = await svc.from('creators').select('status, public_profile').eq('id', reviewId).single()
      expect(account.error).toBeNull()
      expect(account.data).toEqual({ status: 'onboarding', public_profile: null })
    })

    it('refuses malformed stored platform signals before activating or publishing', async () => {
      const dnaId = await insertScan()
      for (const invalid of [
        { followers: -1 }, { followers: 0.5 }, { avg_engagement: 'high' },
        { avg_engagement: -0.1 }, { post_cadence: 7 }, { verified: true },
      ]) {
        const platforms = [{ ...scanned.platforms[0], ...invalid }]
        const changed = await svc.from('creator_dna').update({ ai_draft: { ...scanned, platforms } }).eq('id', dnaId)
        expect(changed.error).toBeNull()
        const denied = await publish({ ...reviewed, platforms })
        expect(denied.error?.message).toBe('invalid_scan_platform')
      }
      const draft = await reviewer.from('creator_dna').select('status, final').eq('id', dnaId).single()
      expect(draft.error).toBeNull()
      expect(draft.data).toEqual({ status: 'draft', final: null })
      const account = await svc.from('creators').select('status').eq('id', reviewId).single()
      expect(account.error).toBeNull()
      expect(account.data?.status).toBe('onboarding')
    })

    it('denies a mismatched account and a suspended reviewer', async () => {
      const dnaId = await insertScan()
      const other = await publish(reviewed, randomUUID(), userId)
      expect(other.error?.message).toBe('forbidden')
      const suspended = await svc.from('creators').update({ status: 'suspended' }).eq('id', reviewId)
      expect(suspended.error).toBeNull()
      expect((await publish()).error?.message).toBe('forbidden')
      const draft = await svc.from('creator_dna').select('status, final').eq('id', dnaId).single()
      expect(draft.error).toBeNull()
      expect(draft.data).toEqual({ status: 'draft', final: null })
      const account = await svc.from('creators').select('status').eq('id', reviewId).single()
      expect(account.data?.status).toBe('suspended')
    })
  })

  it('published creator_dna without final is rejected by check constraint', async () => {
    // service_role bypasses RLS but NOT check constraints
    const { error } = await svc
      .from('creator_dna')
      .insert({ creator_id: userId, status: 'published' })
      // final is intentionally omitted → check (status <> 'published' or final is not null) fires
    expect(error).not.toBeNull()
    // Postgres error code 23514 = check_violation
    expect(error!.code).toBe('23514')
  })
})
