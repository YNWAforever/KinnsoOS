import {randomUUID} from 'node:crypto';import {createClient} from '@supabase/supabase-js';import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';
verifyTestTarget();
export const admin=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
export const anonymous=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_ANON_KEY,{auth:{persistSession:false}});
export async function attestFixtureDraft(client, guideId, revision) {
 const result = await client.rpc('attest_kinnso_guide_draft', {
  p_guide_id: guideId,
  p_expected_revision: revision,
  p_rights_basis: 'original',
  p_statement: 'I wrote the original guide content for this isolated test fixture.',
 });
 if (result.error) throw result.error;
}
export async function fixture(){const ids=[],guides=[],destinations=[];
 async function actor(creator=false){const email=`synthetic-contract-${randomUUID()}@example.test`,password=`Test!${randomUUID()}`;const user=await admin.auth.admin.createUser({email,password,email_confirm:true});if(user.error)throw user.error;const id=user.data.user.id;ids.push(id);if(creator){const result=await admin.from('creators').update({status:'active',display_name:'Synthetic contract author'}).eq('id',id);if(result.error)throw result.error}const client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_ANON_KEY,{auth:{persistSession:false}});const auth=await client.auth.signInWithPassword({email,password});if(auth.error)throw auth.error;return{id,client}}
 async function guide(author,{title='Synthetic contract guide',city='Kyoto',status='published',time='2030-01-01T00:00:00Z'}={}){const result=await admin.from('guides').insert({creator_id:author.id,creator_handle:'synthetic',creator_name:'Synthetic contract author',slug:'synthetic-'+randomUUID(),title,summary:'Explicit synthetic verification data',cover_url:'https://unapproved.test/photo.jpg',city,status,published_at:status==='published'?time:null}).select('id').single();if(result.error)throw result.error;guides.push(result.data.id);return result.data.id}
 async function destination(name,aliases){const result=await admin.from('destinations').insert({slug:'synthetic-'+randomUUID(),name,match_terms:aliases,status:'published',published_at:new Date().toISOString(),sort_order:-100}).select('id').single();if(result.error)throw result.error;destinations.push(result.data.id);return result.data.id}
 async function cleanup(){if(guides.length)await admin.from('guides').delete().in('id',guides);if(destinations.length)await admin.from('destinations').delete().in('id',destinations);for(const id of ids){const result=await admin.auth.admin.deleteUser(id);if(result.error)throw result.error}}
 async function deleteActor(id){const index=ids.indexOf(id);if(index<0)throw new Error('Only this fixture actor may be deleted');const r=await admin.auth.admin.deleteUser(id);if(r.error)throw r.error;ids.splice(index,1);}
 return{actor,guide,destination,deleteActor,cleanup,actorIds:()=>ids.slice()};
}
