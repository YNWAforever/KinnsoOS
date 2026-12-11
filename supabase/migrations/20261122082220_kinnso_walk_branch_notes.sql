-- Editors maintain their branch's note. Only deployment operators link a branch to a walk stop.
create table kinnso_internal.walk_shop_stops (
  walk_id text not null,
  stop_id text not null,
  branch_id uuid not null references kinnso_internal.merchant_branches(id) on delete cascade,
  primary key (walk_id, stop_id)
);
create index walk_shop_stops_branch on kinnso_internal.walk_shop_stops(branch_id);
create table kinnso_internal.branch_visitor_notes (
  branch_id uuid primary key references kinnso_internal.merchant_branches(id) on delete cascade,
  revision integer not null default 0,
  note text,
  expires_at timestamptz,
  check ((note is null) = (expires_at is null)),
  check (length(btrim(note)) between 1 and 240)
);
alter table kinnso_internal.walk_shop_stops enable row level security;
alter table kinnso_internal.branch_visitor_notes enable row level security;
revoke all on kinnso_internal.walk_shop_stops, kinnso_internal.branch_visitor_notes from public, anon, authenticated, service_role;

create function public.get_kinnso_branch_visitor_note(p_merchant_id uuid, p_branch_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_branch_id is null then raise exception 'invalid_branch'; end if;
  perform kinnso_internal.merchant_role(p_merchant_id, kinnso_internal.actor(), p_branch_id, array['owner','clerk']);
  return jsonb_build_object(
    'revision', coalesce(n.revision, 0), 'note', n.note, 'expiresAt', n.expires_at,
    'links', (select coalesce(jsonb_agg(jsonb_build_object('walkId', s.walk_id, 'stopId', s.stop_id) order by s.walk_id, s.stop_id), '[]')
      from kinnso_internal.walk_shop_stops s where s.branch_id = p_branch_id
        and exists (select 1 from public.merchant_public_profiles where id = p_merchant_id)))
    from (values (p_branch_id)) b(id) left join kinnso_internal.branch_visitor_notes n on n.branch_id = b.id;
end $$;

create function public.save_kinnso_branch_visitor_note(p_merchant_id uuid, p_branch_id uuid, p_revision int,
  p_request_id uuid, p_note text, p_expires_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id_ uuid := kinnso_internal.actor();
  fingerprint text;
  prior kinnso_internal.workspace_requests;
  result_ jsonb;
begin
  if p_branch_id is null or p_request_id is null or p_revision is null or p_revision < 0 then raise exception 'invalid_note'; end if;
  perform kinnso_internal.merchant_role(p_merchant_id, actor_id_, p_branch_id, array['owner','clerk']);
  perform pg_advisory_xact_lock(hashtextextended(actor_id_::text || p_request_id::text, 0));
  fingerprint := kinnso_internal.request_digest(jsonb_build_array('walk_note', p_merchant_id, p_branch_id, p_revision, p_note, p_expires_at)::text);
  select * into prior from kinnso_internal.workspace_requests where actor_id = actor_id_ and request_id = p_request_id;
  if found then
    if prior.digest <> fingerprint then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  if (p_note is null) <> (p_expires_at is null) or length(btrim(p_note)) not between 1 and 240
    or p_expires_at <= clock_timestamp() or not isfinite(p_expires_at) then raise exception 'invalid_note'; end if;
  if p_note is not null and (not exists (select 1 from public.merchant_public_profiles where id = p_merchant_id)
    or not exists (select 1 from kinnso_internal.walk_shop_stops where branch_id = p_branch_id)) then raise exception 'invalid_branch_link'; end if;
  insert into kinnso_internal.branch_visitor_notes(branch_id) values (p_branch_id) on conflict do nothing;
  update kinnso_internal.branch_visitor_notes set revision = revision + 1, note = btrim(p_note), expires_at = p_expires_at
    where branch_id = p_branch_id and revision = p_revision returning jsonb_build_object('revision', revision, 'note', note, 'expiresAt', expires_at) into result_;
  if not found then raise exception 'revision_conflict'; end if;
  insert into kinnso_internal.workspace_requests(actor_id, request_id, digest, result) values (actor_id_, p_request_id, fingerprint, result_);
  insert into kinnso_internal.merchant_audit(merchant_id, actor_id, action, entity_id, reason)
    values (p_merchant_id, actor_id_, 'updateVisitorNote', p_branch_id, 'Branch visitor note');
  return result_;
end $$;

create function public.get_kinnso_walk_shop_notes(p_walk_id text)
returns table (stop_id text, branch_name text, note text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.stop_id, b.name, n.note, n.expires_at from kinnso_internal.walk_shop_stops s
    join kinnso_internal.merchant_branches b on b.id = s.branch_id and b.active
    join public.merchant_public_profiles m on m.id = b.merchant_id
    join kinnso_internal.branch_visitor_notes n on n.branch_id = b.id
    where s.walk_id = p_walk_id and n.expires_at > now();
$$;
revoke all on function public.get_kinnso_branch_visitor_note(uuid,uuid),
  public.save_kinnso_branch_visitor_note(uuid,uuid,int,uuid,text,timestamptz),
  public.get_kinnso_walk_shop_notes(text) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_branch_visitor_note(uuid,uuid),
  public.save_kinnso_branch_visitor_note(uuid,uuid,int,uuid,text,timestamptz) to authenticated;
grant execute on function public.get_kinnso_walk_shop_notes(text) to anon, authenticated;
notify pgrst, 'reload schema';
