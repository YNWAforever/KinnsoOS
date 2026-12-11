-- C4b: discard a never-published creator draft.
--
-- Published guides are never hard-deleted by their creator: they are
-- unpublished and retain versions, reader copies and history. Only a guide
-- with no guide_versions can be discarded. A non-cascading reference (booking,
-- offer, pilot intake) makes the delete fail closed as guide_in_use.
-- Requests are idempotent through the existing creator_requests receipt.

create function public.discard_kinnso_guide_draft(
 p_guide_id uuid,
 p_expected_revision integer,
 p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=kinnso_internal.actor();
 d kinnso_internal.guide_drafts;
 prior kinnso_internal.creator_requests;
 digest text;
 result jsonb;
begin
 if not exists(select 1 from public.creators where id=actor and status='active') then
  raise exception 'creator_required';
 end if;
 if p_guide_id is null or p_request_id is null or p_expected_revision is null or p_expected_revision<1 then
  raise exception 'invalid_draft';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
 digest:=kinnso_internal.request_digest(jsonb_build_object('action','discardDraft','id',p_guide_id,'expected',p_expected_revision)::text);
 select * into prior from kinnso_internal.creator_requests where actor_id=actor and request_id=p_request_id;
 if found then
  if prior.digest<>digest then raise exception 'idempotency_conflict'; end if;
  return prior.result;
 end if;
 perform 1 from public.guides where id=p_guide_id and creator_id=actor for update;
 if not found then raise exception 'guide_not_found'; end if;
 select * into d from kinnso_internal.guide_drafts where guide_id=p_guide_id for update;
 if not found then raise exception 'guide_not_found'; end if;
 if d.revision<>p_expected_revision then raise exception 'revision_conflict'; end if;
 if exists(select 1 from public.guide_versions where guide_id=p_guide_id) then
  raise exception 'guide_published';
 end if;
 if exists(select 1 from public.guide_saves where guide_id=p_guide_id) then
  raise exception 'guide_in_use';
 end if;
 begin
  delete from public.guides where id=p_guide_id and creator_id=actor;
 exception when foreign_key_violation then
  raise exception 'guide_in_use';
 end;
 result:=jsonb_build_object('discarded',true,'id',p_guide_id);
 insert into kinnso_internal.creator_requests values(actor,p_request_id,digest,result,now());
 return result;
end $$;

revoke all on function public.discard_kinnso_guide_draft(uuid,integer,uuid) from public,anon,service_role;
grant execute on function public.discard_kinnso_guide_draft(uuid,integer,uuid) to authenticated;
