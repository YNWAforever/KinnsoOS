import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';

test('field review digest identifies the ordered observations and preserves legacy approvals',()=>{
  const target=verifyTestTarget();
  const sql=`begin;
    do $$ declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); field jsonb; content jsonb; plain jsonb; bad jsonb;
    begin
      plain:=jsonb_build_object('days',jsonb_build_array(jsonb_build_object('stops',jsonb_build_array(
        jsonb_build_object('walkStopId',a),jsonb_build_object('walkStopId',b),jsonb_build_object('walkStopId',c)))));
      field:=jsonb_build_object('meeting','East gate','checkedOn','2025-01-15','legs',jsonb_build_array(
        jsonb_build_object('from',a,'to',b,'minutes',3,'directions','Turn left','arrival','Lift','access','unchecked','accessNote',''),
        jsonb_build_object('from',b,'to',c,'minutes',4,'directions','Cross here','arrival','Stairs','access','barrier','accessNote','Steps')));
      content:=jsonb_set(plain,'{days,0,fieldDirections}',field);
      perform kinnso_internal.check_field_directions(content,true);
      if kinnso_internal.pilot_digest(jsonb_build_object('content',plain)) is distinct from kinnso_internal.pilot_digest_without_directions(jsonb_build_object('content',plain))
        then raise exception 'legacy digest changed'; end if;
      if kinnso_internal.pilot_digest(jsonb_build_object('content',content)) is not distinct from kinnso_internal.pilot_digest(jsonb_build_object('content',jsonb_set(content,'{days,0,fieldDirections,meeting}','"West gate"')))
        then raise exception 'meeting edit escaped review'; end if;
      for bad in select value from jsonb_array_elements(jsonb_build_array(
        jsonb_set(content,'{days,0,fieldDirections,legs,0,to}',to_jsonb(c)),jsonb_set(content,'{days,0,fieldDirections,checkedOn}','"2999-01-01"'),
        jsonb_set(content,'{days,0,fieldDirections,legs,1,accessNote}','""'),jsonb_set(content,'{days,0,fieldDirections,observer}','"private"'))) loop
        begin perform kinnso_internal.check_field_directions(bad,true); raise exception 'accepted invalid field';
        exception when raise_exception then if sqlerrm='accepted invalid field' then raise; end if; end;
      end loop;
    end $$; rollback;`;
  execFileSync('docker',['exec','-i',target.identity.dbId,'psql','-Xq','-U','postgres','-v','ON_ERROR_STOP=1'],{input:sql});
});
