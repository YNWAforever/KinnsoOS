-- Keep observations on the authored day. Private source and observer references stay in the pilot intake.
create function kinnso_internal.check_field_directions(content jsonb, publishing boolean) returns void
language plpgsql stable set search_path='' as $$
declare day jsonb; field jsonb; leg jsonb; i integer; stamp text;
begin
 for day in select value from jsonb_array_elements(content->'days') loop
  if not day ? 'fieldDirections' then continue; end if;
  field := day->'fieldDirections';
  perform kinnso_internal.keys(field,array['meeting','checkedOn','legs']);
  if jsonb_array_length(content->'days')<>1 or jsonb_array_length(day->'stops')<>3
   or jsonb_typeof(field->'meeting') is distinct from 'string' or length(field->>'meeting')>240
   or jsonb_typeof(field->'checkedOn') is distinct from 'string' or jsonb_typeof(field->'legs') is distinct from 'array'
   or jsonb_array_length(field->'legs')<>2 then raise exception 'invalid_draft'; end if;
  stamp:=field->>'checkedOn';
  if stamp<>'' and (stamp !~ '^\d{4}-\d{2}-\d{2}$' or to_char(stamp::date,'YYYY-MM-DD')<>stamp
    or stamp::date>(statement_timestamp() at time zone 'Asia/Hong_Kong')::date) then raise exception 'invalid_draft'; end if;
  if publishing and (stamp='' or btrim(field->>'meeting')='') then raise exception 'invalid_guide'; end if;
  for i in 0..1 loop
   leg:=field->'legs'->i;
   perform kinnso_internal.keys(leg,array['from','to','minutes','directions','arrival','access','accessNote']);
   if not (leg ?& array['from','to','minutes','directions','arrival','access','accessNote'])
     or jsonb_typeof(leg->'from') is distinct from 'string' or jsonb_typeof(leg->'to') is distinct from 'string'
     or leg->>'from' is distinct from day->'stops'->i->>'walkStopId' or leg->>'to' is distinct from day->'stops'->(i+1)->>'walkStopId'
     or jsonb_typeof(leg->'directions') is distinct from 'string' or length(leg->>'directions')>1000
     or jsonb_typeof(leg->'arrival') is distinct from 'string' or length(leg->>'arrival')>240
     or jsonb_typeof(leg->'accessNote') is distinct from 'string' or length(leg->>'accessNote')>500
     or jsonb_typeof(leg->'access') is distinct from 'string' or leg->>'access' not in ('unchecked','observed','barrier')
     or (leg->>'access'='unchecked' and leg->>'accessNote'<>'')
     or (leg->'minutes'<>'null'::jsonb and (jsonb_typeof(leg->'minutes')<>'number' or (leg->>'minutes') !~ '^[1-9][0-9]{0,3}$' or (leg->>'minutes')::numeric>1440))
    then raise exception 'invalid_draft'; end if;
   if publishing and (leg->>'minutes' is null or btrim(leg->>'directions')='' or btrim(leg->>'arrival')=''
     or (leg->>'access'<>'unchecked' and btrim(leg->>'accessNote')='')) then raise exception 'invalid_guide'; end if;
  end loop;
 end loop;
end $$;

do $$
declare body text:=pg_get_functiondef('kinnso_internal.legacy_save_kinnso_guide_draft(uuid,integer,uuid,jsonb)'::regprocedure);
 needle text:='perform kinnso_internal.keys(day,array[''offset'',''title'',''stops'']);';
begin
 if position(needle in body)=0 then raise exception 'Unexpected draft validator'; end if;
 body:=replace(body,needle,'perform kinnso_internal.keys(day,array[''offset'',''title'',''stops'',''fieldDirections'']);');
 needle:='perform kinnso_internal.check_walk_stop_ids(p_payload->''content'');';
 if position(needle in body)=0 then raise exception 'Unexpected identity validator'; end if;
 execute replace(body,needle,needle||' perform kinnso_internal.check_field_directions(p_payload->''content'',false);');
end $$;

alter function kinnso_internal.walk_guide_content(uuid,integer,jsonb) rename to walk_content_without_directions;
create function kinnso_internal.walk_guide_content(p_guide uuid,p_previous integer,p_content jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare snapshot jsonb; field jsonb:=p_content#>'{days,0,fieldDirections}';
begin
 perform kinnso_internal.check_field_directions(p_content,true);
 snapshot:=kinnso_internal.walk_content_without_directions(p_guide,p_previous,p_content #- '{days,0,fieldDirections}');
 if field is not null then snapshot:=jsonb_set(snapshot,'{days,0,fieldDirections}',field); end if;
 return snapshot;
end $$;

alter function kinnso_internal.pilot_digest(jsonb) rename to pilot_digest_without_directions;
create function kinnso_internal.pilot_digest(payload jsonb) returns text language sql immutable set search_path='' as $$
 select case when payload#>'{content,days,0,fieldDirections}' is null then kinnso_internal.pilot_digest_without_directions(payload)
 else kinnso_internal.request_digest(jsonb_build_array(kinnso_internal.pilot_digest_without_directions(payload),payload#>'{content,days,0,fieldDirections}')::text) end;
$$;
revoke all on function kinnso_internal.check_field_directions(jsonb,boolean),kinnso_internal.walk_guide_content(uuid,integer,jsonb),kinnso_internal.pilot_digest(jsonb) from public,anon,authenticated,service_role;
