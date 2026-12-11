-- A branch keeps one link to one current walk stop. Editors manage it directly;
-- the link only decides where the branch's visitor note appears.
create unique index walk_shop_stops_one_per_branch on kinnso_internal.walk_shop_stops(branch_id);

create function public.link_kinnso_walk_shop_stop(p_merchant_id uuid, p_branch_id uuid, p_request_id uuid, p_walk_id text, p_stop_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id_ uuid := kinnso_internal.actor();
  fingerprint text;
  prior kinnso_internal.workspace_requests;
  result_ jsonb;
  taken uuid;
begin
  if p_request_id is null or p_walk_id is null or p_stop_id is null
    or p_walk_id !~ '^[A-Za-z0-9-]{1,80}$' or p_stop_id !~ '^[A-Za-z0-9:._-]{1,200}$' then raise exception 'invalid_stop_link'; end if;
  perform kinnso_internal.merchant_role(p_merchant_id, actor_id_, p_branch_id, array['owner','clerk']);
  if not exists(select 1 from public.merchant_public_profiles where id = p_merchant_id) then raise exception 'merchant_not_public'; end if;
  perform pg_advisory_xact_lock(hashtextextended('walk_stop:' || p_walk_id || ':' || p_stop_id, 0));
  select branch_id into taken from kinnso_internal.walk_shop_stops
    where walk_id = p_walk_id and stop_id = p_stop_id and branch_id <> p_branch_id;
  if taken is not null then raise exception 'stop_already_linked'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id_::text || p_request_id::text, 0));
  fingerprint := kinnso_internal.request_digest(jsonb_build_array('walk_stop_link', p_merchant_id, p_branch_id, p_walk_id, p_stop_id)::text);
  select * into prior from kinnso_internal.workspace_requests where actor_id = actor_id_ and request_id = p_request_id;
  if found then
    if prior.digest <> fingerprint then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  delete from kinnso_internal.walk_shop_stops where branch_id = p_branch_id;
  insert into kinnso_internal.walk_shop_stops(walk_id, stop_id, branch_id) values (p_walk_id, p_stop_id, p_branch_id);
  result_ := jsonb_build_object('walkId', p_walk_id, 'stopId', p_stop_id);
  insert into kinnso_internal.workspace_requests(actor_id, request_id, digest, result) values (actor_id_, p_request_id, fingerprint, result_);
  insert into kinnso_internal.merchant_audit(merchant_id, actor_id, action, entity_id, reason)
    values (p_merchant_id, actor_id_, 'linkWalkStop', p_branch_id, 'Branch linked to a walk stop');
  return result_;
end $$;

create function public.unlink_kinnso_walk_shop_stop(p_merchant_id uuid, p_branch_id uuid, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id_ uuid := kinnso_internal.actor();
  fingerprint text;
  prior kinnso_internal.workspace_requests;
  result_ jsonb;
begin
  if p_request_id is null then raise exception 'invalid_stop_link'; end if;
  perform kinnso_internal.merchant_role(p_merchant_id, actor_id_, p_branch_id, array['owner','clerk']);
  perform pg_advisory_xact_lock(hashtextextended(actor_id_::text || p_request_id::text, 0));
  fingerprint := kinnso_internal.request_digest(jsonb_build_array('walk_stop_unlink', p_merchant_id, p_branch_id)::text);
  select * into prior from kinnso_internal.workspace_requests where actor_id = actor_id_ and request_id = p_request_id;
  if found then
    if prior.digest <> fingerprint then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  delete from kinnso_internal.walk_shop_stops where branch_id = p_branch_id;
  result_ := jsonb_build_object('linked', false);
  insert into kinnso_internal.workspace_requests(actor_id, request_id, digest, result) values (actor_id_, p_request_id, fingerprint, result_);
  insert into kinnso_internal.merchant_audit(merchant_id, actor_id, action, entity_id, reason)
    values (p_merchant_id, actor_id_, 'unlinkWalkStop', p_branch_id, 'Branch unlinked from its walk stop');
  return result_;
end $$;

revoke all on function public.link_kinnso_walk_shop_stop(uuid,uuid,uuid,text,text),
  public.unlink_kinnso_walk_shop_stop(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.link_kinnso_walk_shop_stop(uuid,uuid,uuid,text,text),
  public.unlink_kinnso_walk_shop_stop(uuid,uuid,uuid) to authenticated;
notify pgrst, 'reload schema';
