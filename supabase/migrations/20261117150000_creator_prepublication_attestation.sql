-- C5: pre-publication rights attestation.
--
-- A creator must attest the saved draft revision before it can be published.
-- The attestation is separate from the public per-version receipt: publishing
-- promotes the current draft attestation into guide_version_attestations so
-- the public honesty projection has a receipt for the version that went live.
--
-- The draft attestation is keyed by (guide_id, draft_revision), not merely by
-- the next version number, so editing and saving the draft invalidates the
-- reviewed statement. Licensed content additionally needs at least one source
-- before attestation and publication; original content does not.
--
-- Studio and pilot guides keep their existing review/confirmation gates and are
-- exempt here; this checkpoint covers the creator-account publication path.

create table kinnso_internal.guide_draft_attestations (
  guide_id uuid not null references public.guides(id) on delete cascade,
  draft_revision integer not null check (draft_revision > 0),
  attester_id uuid not null references auth.users(id) on delete cascade,
  rights_basis text not null check (rights_basis in ('original', 'licensed')),
  statement text not null check (char_length(statement) between 40 and 2000),
  statement_hash text not null check (statement_hash ~ '^[0-9a-f]{64}$'),
  attested_at timestamptz not null default now(),
  primary key (guide_id, draft_revision)
);
alter table kinnso_internal.guide_draft_attestations enable row level security;
revoke all on kinnso_internal.guide_draft_attestations
  from public, anon, authenticated, service_role;

create function public.attest_kinnso_guide_draft(
  p_guide_id uuid,
  p_expected_revision integer,
  p_rights_basis text,
  p_statement text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := kinnso_internal.actor();
  g public.guides;
  d kinnso_internal.guide_drafts;
  v_statement text := btrim(coalesce(p_statement, ''));
  v_hash text;
  v_existing kinnso_internal.guide_draft_attestations;
  v_attested_at timestamptz;
  v_next integer;
begin
  if not exists (select 1 from public.creators where id = actor and status = 'active') then
    raise exception 'creator_required'; end if;
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'invalid_draft'; end if;
  if p_rights_basis is null or p_rights_basis not in ('original', 'licensed') then
    raise exception 'invalid_attestation'; end if;
  if char_length(v_statement) not between 40 and 2000 then
    raise exception 'invalid_attestation'; end if;
  select * into g from public.guides where id = p_guide_id and creator_id = actor for update;
  if not found then raise exception 'guide_not_found'; end if;
  if g.synthetic then raise exception 'synthetic_guide'; end if;
  select * into d from kinnso_internal.guide_drafts where guide_id = g.id for update;
  if not found then raise exception 'guide_not_found'; end if;
  if d.revision <> p_expected_revision then raise exception 'revision_conflict'; end if;
  if p_rights_basis = 'licensed' and jsonb_array_length(g.source_refs) < 1 then
    raise exception 'source_required'; end if;
  v_hash := kinnso_internal.request_digest(v_statement);
  insert into kinnso_internal.guide_draft_attestations
    (guide_id, draft_revision, attester_id, rights_basis, statement, statement_hash)
    values (g.id, d.revision, actor, p_rights_basis, v_statement, v_hash)
    on conflict (guide_id, draft_revision) do nothing;
  if not found then
    select * into v_existing
      from kinnso_internal.guide_draft_attestations
      where guide_id = g.id and draft_revision = d.revision;
    if v_existing.attester_id <> actor
      or v_existing.rights_basis <> p_rights_basis
      or v_existing.statement_hash <> v_hash then
      raise exception 'attestation_conflict'; end if;
  end if;
  select attested_at into v_attested_at
    from kinnso_internal.guide_draft_attestations
    where guide_id = g.id and draft_revision = d.revision;
  select coalesce(max(version), 0) + 1 into v_next
    from public.guide_versions where guide_id = g.id;
  return jsonb_build_object(
    'guideId', g.id,
    'draftRevision', d.revision,
    'version', v_next,
    'rightsBasis', p_rights_basis,
    'attestedAt', v_attested_at);
end $$;

-- Creator projection: add the saved draft revision, the version the next
-- publish will create, and the attestation for that exact revision.
create or replace function kinnso_internal.guide_author_honesty_payload(p_guide_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select kinnso_internal.guide_honesty_payload(g.id)
    || jsonb_build_object(
      'published', g.status = 'published',
      'sources', g.source_refs,
      'nextVersion', (select coalesce(max(v.version), 0) + 1
        from public.guide_versions v where v.guide_id = g.id),
      'draftRevision', (select d.revision
        from kinnso_internal.guide_drafts d where d.guide_id = g.id),
      'draftAttestation', (
        select jsonb_build_object(
          'draftRevision', a.draft_revision,
          'rightsBasis', a.rights_basis,
          'attestedAt', a.attested_at)
        from kinnso_internal.guide_draft_attestations a
        where a.guide_id = g.id
          and a.draft_revision = (select d.revision
            from kinnso_internal.guide_drafts d where d.guide_id = g.id)))
  from public.guides g
  where g.id = p_guide_id;
$$;
revoke all on function kinnso_internal.guide_author_honesty_payload(uuid)
  from public, anon, authenticated, service_role;

-- Publish gate. This wraps the existing studio/legacy writer, so the API's
-- pilot wrapper and the public creator wrapper both reach it. Pilot and studio
-- guides keep their own review gates and are exempt.
create or replace function kinnso_internal.publish_kinnso_guide_draft(
  p_draft_id uuid, p_expected_revision integer, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  h_id uuid; result jsonb; expected_payload jsonb;
  actor uuid := kinnso_internal.actor();
  g public.guides; d kinnso_internal.guide_drafts;
  att kinnso_internal.guide_draft_attestations;
  v_version integer;
begin
  h_id := kinnso_internal.assert_studio_guide_write(p_draft_id, p_request_id, p_expected_revision, null, 'publish');
  if h_id is not null then
    select payload into expected_payload from kinnso_internal.studio_handoffs where id = h_id;
    if not exists(select 1 from kinnso_internal.guide_drafts where guide_id = p_draft_id and payload = expected_payload) then
      raise exception 'revision_conflict'; end if;
  end if;
  if not exists(select 1 from kinnso_internal.studio_guide_bindings where guide_id = p_draft_id)
    and not exists(select 1 from kinnso_internal.pilot_content_intakes where guide_id = p_draft_id) then
    if p_expected_revision is null or p_expected_revision < 1 then raise exception 'invalid_draft'; end if;
    select * into g from public.guides where id = p_draft_id and creator_id = actor;
    if not found then raise exception 'guide_not_found'; end if;
    select * into d from kinnso_internal.guide_drafts where guide_id = p_draft_id;
    if not found then raise exception 'guide_not_found'; end if;
    if d.revision <> p_expected_revision then raise exception 'revision_conflict'; end if;
    select * into att from kinnso_internal.guide_draft_attestations
      where guide_id = p_draft_id and draft_revision = p_expected_revision;
    if not found or att.attester_id <> actor then raise exception 'attestation_required'; end if;
    if att.rights_basis = 'licensed' and jsonb_array_length(g.source_refs) < 1 then
      raise exception 'source_required'; end if;
  end if;
  result := kinnso_internal.legacy_publish_kinnso_guide_draft(p_draft_id, p_expected_revision, p_request_id);
  -- Promote the reviewed draft statement to the public per-version receipt.
  select max(version) into v_version from public.guide_versions where guide_id = p_draft_id;
  insert into kinnso_internal.guide_version_attestations
    (guide_id, version, attester_id, rights_basis, statement, statement_hash, attested_at)
  select da.guide_id, v_version, da.attester_id, da.rights_basis, da.statement, da.statement_hash, da.attested_at
  from kinnso_internal.guide_draft_attestations da
  where da.guide_id = p_draft_id and da.draft_revision = p_expected_revision
  on conflict (guide_id, version) do nothing;
  delete from kinnso_internal.studio_write_permits where transaction_id = txid_current() and guide_id = p_draft_id;
  return result;
end $$;
revoke all on function kinnso_internal.publish_kinnso_guide_draft(uuid, integer, uuid)
  from public, anon, authenticated, service_role;

revoke all on function public.attest_kinnso_guide_draft(uuid, integer, text, text) from public, anon;
grant execute on function public.attest_kinnso_guide_draft(uuid, integer, text, text) to authenticated;
