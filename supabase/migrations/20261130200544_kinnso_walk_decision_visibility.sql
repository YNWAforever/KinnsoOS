-- Stop counting new activity against a revoked or superseded public approval, even before another version is bound.
create function kinnso_internal.end_revoked_walk_binding() returns trigger language plpgsql set search_path='' as $$
begin
 update kinnso_internal.pilot_walk_bindings set ended_at=clock_timestamp() where publication_id=new.id and ended_at is null;
 return new;
end $$;
create trigger end_revoked_pilot_binding after update of status on kinnso_internal.walk_publications
 for each row when(old.status='approved' and new.status='revoked') execute function kinnso_internal.end_revoked_walk_binding();
revoke all on function kinnso_internal.end_revoked_walk_binding() from public,anon,authenticated,service_role;

-- The read-only moderator retains the control-room view. Decision reasons and frozen reports follow the report reader's admin/owner check.
do $$
declare body text:=pg_get_functiondef('kinnso_internal.pilot_snapshot(uuid)'::regprocedure);
 old_clause text:='from kinnso_internal.pilot_walk_decisions where run_id=r.id)';
begin
 if position(old_clause in body)=0 then raise exception 'Unsupported decision snapshot'; end if;
 execute replace(body,old_clause,'from kinnso_internal.pilot_walk_decisions where run_id=r.id and public.is_active_ops_role(''admin''))');
end $$;
