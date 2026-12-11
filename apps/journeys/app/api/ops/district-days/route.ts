import {apiContext,backendFailure,boundedBody,failure,reply} from '../../../../lib/api/server';
import {object,uuid} from '../../../../lib/api/validation';

export async function GET(request:Request){
  const ctx=await apiContext(request,'ops');
  if(ctx.response)return ctx.response;
  if(!ctx.actor.roles.includes('ops'))return failure('FORBIDDEN',403);
  const {data,error}=await ctx.client.rpc('admin_kinnso_district_day',{p_edition:null,p_action:'options'});
  return error?backendFailure(error):reply({ok:true,data});
}
export async function POST(request:Request){
  const ctx=await apiContext(request,'ops',true);
  if(ctx.response)return ctx.response;
  if(!ctx.actor.roles.includes('ops'))return failure('FORBIDDEN',403);
  let body:Record<string,unknown>;
  try{
    body=object(await boundedBody(request,12000),['editionId','action','input']);
    if(!uuid(body.editionId)||!['preview','publish','suspend'].includes(String(body.action)))return failure('INVALID',400);
  }catch{return failure('INVALID',400);}
  const {data,error}=await ctx.client.rpc('admin_kinnso_district_day',{p_edition:body.editionId,p_action:body.action,p_input:body.input??{}});
  return error?backendFailure(error):reply({ok:true,data});
}
