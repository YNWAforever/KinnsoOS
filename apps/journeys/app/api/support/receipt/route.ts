import {parseSupportCommand} from "../../../../lib/notifications/support-command";
import {apiContext,backendFailure,boundedBody,failure,reply} from '../../../../lib/api/server';
import {object,uuid} from '../../../../lib/api/validation';
export async function POST(request:Request){const ctx=await apiContext(request,'notifications',true);if(ctx.response)return ctx.response;let requestId:string,command:Record<string,unknown>;
 try{const b=object(await boundedBody(request,12000),['requestId','command']);if(!uuid(b.requestId))return failure('INVALID',400);requestId=b.requestId;command=parseSupportCommand(b.command);
  }catch{return failure('INVALID',400);}
 try{const r=await ctx.client.rpc('get_kinnso_support_request_receipt',{p_request_id:requestId,p_command:command});return r.error?backendFailure(r.error):reply({ok:true,data:{result:r.data}});}catch{return failure('UNAVAILABLE',503);}}
