import {object,uuid} from '../api/validation.ts';

export function parseSupportCommand(input:unknown) {
  const command=object(input,['type','id','expectedRevision','subject','message','linkedEventId','ownerId','status','reason','context','replacementId']);
  if (command.replacementId!==undefined && (command.type!=='review' || command.status!=='resolved' || !uuid(command.replacementId))) throw Error('INVALID');
  if (command.context !== undefined && command.type!=='create') throw Error('INVALID');
  if (command.context != null) {
    const context=object(command.context,['type','id','stopId','category']);
    if (!uuid(context.id)) throw Error('INVALID');
    if (context.type==='walk') {
      if (!uuid(context.stopId) || !['directions','access','closure'].includes(String(context.category))) throw Error('INVALID');
    } else if (context.type==='district') {
      if (Object.keys(context).length!==3 || !['directions','access','closure'].includes(String(context.category))) throw Error('INVALID');
    } else if (context.type!=='mission' || Object.keys(context).length!==2) throw Error('INVALID');
  }
  return command;
}
