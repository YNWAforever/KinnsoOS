import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';

test('a draft field plan uses authenticated revisions and replay, locks on recruitment, and is private',()=>{
  const {identity}=verifyTestTarget();
  const sql=`begin;
    do $$ declare actor uuid:=gen_random_uuid(); member uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid();
      request uuid:=gen_random_uuid(); command jsonb; receipt jsonb; r kinnso_internal.pilot_runs;
    begin
      insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values(actor,actor||'@example.test',now(),'{}','{}');
      insert into auth.sessions(id,user_id,created_at,updated_at) values(actor,actor,now(),now());
      insert into public.kinnso_ops_members(id,user_id,display_name,status,role) values(member,actor,'Field test','active','admin');
      insert into kinnso_internal.pilot_runs(id,name,run_type,data_classification,candidate_release_sha,environment_origin,created_by_ops_member_id)
        values(rid,'Field test','walk','synthetic',repeat('a',40),'http://localhost',member) returning * into r;
      if kinnso_internal.district_decision_evidence(r,'{}') <> '{}' then raise exception 'legacy snapshot changed'; end if;
      perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',actor)::text,true);
      set local role authenticated;
      command:=jsonb_build_object('type','configureDistrictFieldPlan','runId',rid,'expectedRevision',r.revision,'firstDay','2026-11-01','minimumUnaided',4,'criteriaRef','field-review');
      receipt:=public.admin_apply_kinnso_pilot_command(request,command);
      if receipt#>>'{snapshot,walk,fieldPlan,to}' is distinct from '2026-11-14' then raise exception 'incorrect plan: %',receipt#>'{snapshot,walk,fieldPlan}'; end if;
      if (public.admin_apply_kinnso_pilot_command(request,command)#>'{snapshot,walk,fieldPlan}') is distinct from receipt#>'{snapshot,walk,fieldPlan}' then raise exception 'plan replay changed'; end if;
      reset role;
      update kinnso_internal.pilot_runs set status='recruiting' where id=rid returning * into r;
      command:=command||jsonb_build_object('expectedRevision',r.revision);
      set local role authenticated;
      begin perform public.admin_apply_kinnso_pilot_command(gen_random_uuid(),command); raise exception 'edited locked plan';
      exception when raise_exception then if sqlerrm<>'CONFLICT' then raise; end if; end;
      reset role;
      update public.kinnso_ops_members set role='moderator' where id=member;
      set local role authenticated;
      if (public.get_kinnso_ops_pilot(rid)#>>'{walk,fieldPlan}') is not null then raise exception 'moderator saw criteria'; end if;
      begin perform public.admin_apply_kinnso_pilot_command(request,command); raise exception 'moderator read private receipt';
      exception when raise_exception then if sqlerrm<>'FORBIDDEN' then raise; end if; end;
    end $$; reset role; select 'verified'; rollback;`;
  const output=execFileSync('docker',['exec','-i',identity.dbId,'psql','-XAtq','-v','ON_ERROR_STOP=1','-U','postgres'],{input:sql,encoding:'utf8'});
  assert.equal(output.trim(),'verified');
});
