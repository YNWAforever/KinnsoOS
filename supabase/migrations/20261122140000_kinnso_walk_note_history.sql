-- A branch owner or clerk can read the recent link and note changes for that branch.
create or replace function public.get_kinnso_walk_note_history(p_merchant_id uuid, p_branch_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare actor_id_ uuid; result jsonb;
begin
  if p_branch_id is null then raise exception 'invalid_branch'; end if;
  actor_id_ := kinnso_internal.actor();
  perform kinnso_internal.merchant_role(p_merchant_id, actor_id_, p_branch_id, array['owner','clerk']);
  select coalesce(jsonb_agg(jsonb_build_object('action', action, 'reason', reason, 'at', created_at)
    order by created_at desc), '[]'::jsonb)
  into result
  from (
    select action, reason, created_at from kinnso_internal.merchant_audit
    where merchant_id = p_merchant_id and entity_id = p_branch_id
      and action in ('linkWalkStop','unlinkWalkStop','updateVisitorNote')
    order by created_at desc limit 20
  ) recent;
  return jsonb_build_object('history', result);
end $$;
revoke all on function public.get_kinnso_walk_note_history(uuid,uuid) from public, anon, service_role;
grant execute on function public.get_kinnso_walk_note_history(uuid,uuid) to authenticated;
notify pgrst, 'reload schema';
