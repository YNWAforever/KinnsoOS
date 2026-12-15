import {readCurrentActor} from '../../../lib/auth/actor';
import {failure, reply} from '../../../lib/api/server';
export async function GET(){
  const session=await readCurrentActor();
  if(session.status==='unavailable') return failure('UNAVAILABLE',503);
  return reply({ok:true,data:session.status==='authenticated'?session.actor:null});
}
