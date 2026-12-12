-- Reconcile publication retries before checking the current draft revision.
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
    -- A successful publish advances the draft revision. Let the original writer
    -- verify the request digest and return its stored result on an exact retry.
    perform 1 from kinnso_internal.creator_requests
      where actor_id = actor and request_id = p_request_id for share;
    if found then
      return kinnso_internal.legacy_publish_kinnso_guide_draft(p_draft_id, p_expected_revision, p_request_id);
    end if;
    if d.revision <> p_expected_revision then raise exception 'revision_conflict'; end if;
    select * into att from kinnso_internal.guide_draft_attestations
      where guide_id = p_draft_id and draft_revision = p_expected_revision;
    if not found or att.attester_id <> actor then raise exception 'attestation_required'; end if;
    if att.rights_basis = 'licensed' and jsonb_array_length(g.source_refs) < 1 then
      raise exception 'source_required'; end if;
  end if;
  result := kinnso_internal.legacy_publish_kinnso_guide_draft(p_draft_id, p_expected_revision, p_request_id);
  -- Promote the reviewed draft statement to the public per-version receipt.
  v_version := (result #>> '{snapshot,version}')::integer;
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
