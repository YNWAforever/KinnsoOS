-- Walk context is resolved once, even if this approved publication has since been superseded.
alter table kinnso_internal.support_cases add column walk_context jsonb;
create index support_open_walk_market on kinnso_internal.support_cases ((walk_context->>'runId'),(walk_context->>'market')) where walk_context is not null and status<>'resolved';
create function kinnso_internal.walk_support_context(a uuid, c jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare resolved jsonb;
begin
 perform kinnso_internal.keys(c,array['type','id','stopId','category']);
 if c->>'type' is distinct from 'walk' or c->>'category' is null or c->>'category' not in ('directions','access','closure') then raise exception 'invalid_command'; end if;
 select jsonb_build_object('type','walk','id',w.id,'guideVersion',w.guide_version,'runId',r.id,'market',b.market,
   'stopId',coalesce(s.stop->>'walkStopId',s.stop->>'id'),'stopName',s.stop->>'title','category',c->>'category','walkId',w.walk_id)
 into strict resolved from kinnso_internal.pilot_walk_bindings b join kinnso_internal.pilot_runs r on r.id=b.run_id
 join kinnso_internal.walk_publications w on w.id=b.publication_id
 join public.guide_versions v on (v.guide_id,v.version)=(w.guide_id,w.guide_version)
 cross join lateral kinnso_internal.walk_stops(v.content) s
 join kinnso_internal.pilot_walk_assignments a1 on (a1.run_id,a1.market)=(b.run_id,b.market)
 join kinnso_internal.pilot_participants p on (p.run_id,p.id)=(a1.run_id,a1.participant_id)
 where w.id=(c->>'id')::uuid and coalesce(s.stop->>'walkStopId',s.stop->>'id')=c->>'stopId' and r.run_type='walk' and r.status='running'
 and p.role='traveller' and p.status='active' and p.user_id=a and p.consented_at is not null
 for share of r,p,a1;
 return resolved;
exception when no_data_found or too_many_rows then raise exception 'forbidden';
end $$;

create function kinnso_internal.walk_replacement(context jsonb, replacement uuid) returns jsonb
language plpgsql set search_path='' as $$
begin
 if context is null or not exists(select 1 from kinnso_internal.walk_publications w
 join kinnso_internal.pilot_walk_bindings b on b.publication_id=w.id where b.run_id=(context->>'runId')::uuid
 and b.market=context->>'market' and w.walk_id=context->>'walkId' and w.id=replacement and w.status='approved'
 and w.guide_id=(select original.guide_id from kinnso_internal.walk_publications original where original.id=(context->>'id')::uuid)
 and b.ended_at is null and w.guide_version>(context->>'guideVersion')::int for share of b,w) then raise exception 'invalid_review'; end if;
 return context || jsonb_build_object('replacementId',replacement);
end $$;

-- Preserve the existing command, quotas, private message visibility, revision checks and receipt digest.
do $$
declare writer text:=pg_get_functiondef('public.apply_kinnso_support_command(uuid,jsonb)'::regprocedure);
 receipt text:=pg_get_functiondef('public.get_kinnso_support_request_receipt(uuid,jsonb)'::regprocedure);
 listing text:=pg_get_functiondef('public.get_kinnso_support(boolean,uuid)'::regprocedure);
 anchor text:='if p_command?''context''and jsonb_typeof';
begin
 if position(anchor in writer)=0 or position('context_mission)returning' in writer)=0 or position('context_mission uuid;' in writer)=0
   or position('set owner_id=owner,status=' in writer)=0 or position('if kind=''create''and p_command?''context''' in receipt)=0
   or position('else null end,''updatedAt''' in listing)=0 then raise exception 'Unexpected support implementation'; end if;
 writer:=replace(writer,'context_mission uuid;','context_mission uuid; walk_case jsonb;');
 writer:=replace(writer,'''reason'',''context'']','''reason'',''context'',''replacementId'']');
 receipt:=replace(receipt,'''reason'',''context'']','''reason'',''context'',''replacementId'']');
 writer:=replace(writer,'if p_command?''context''and kind<>', $s$if p_command?'replacementId' and (kind<>'review' or p_command->>'status' is distinct from 'resolved' or p_command->>'replacementId' is null) then raise exception 'invalid_command'; end if;
 if p_command?'context'and kind<>$s$);
 writer:=replace(writer,anchor,$s$if p_command#>>'{context,type}'='walk' then walk_case:=kinnso_internal.walk_support_context(a,p_command->'context'); elsif p_command?'context'and jsonb_typeof$s$);
 writer:=replace(writer,'linked_event_id,mission_id)values','linked_event_id,mission_id,walk_context)values');
 writer:=replace(writer,'context_mission)returning','context_mission,walk_case)returning');
 writer:=replace(writer,'set owner_id=owner,status=', $s$set walk_context=case when p_command?'replacementId' then kinnso_internal.walk_replacement(c.walk_context,(p_command->>'replacementId')::uuid) else c.walk_context end,owner_id=owner,status=$s$);
 receipt:=replace(receipt,'if kind=''create''and p_command?''context''', $s$if kind='create' and p_command#>>'{context,type}'='walk' then perform kinnso_internal.walk_support_context(a,p_command->'context'); elsif kind='create'and p_command?'context'$s$);
 listing:=replace(listing,'else null end,''updatedAt''','else walk_context end,''updatedAt''');
 execute writer; execute receipt; execute listing;
end $$;
revoke all on function kinnso_internal.walk_support_context(uuid,jsonb),kinnso_internal.walk_replacement(jsonb,uuid) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
