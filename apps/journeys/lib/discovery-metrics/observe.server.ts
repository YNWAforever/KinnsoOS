import {after} from 'next/server';
import {crawlerEvent,measurable} from './sources.ts';
import {safeEvents,sendCounters} from './write.ts';
import type {DiscoveryEvent} from './contracts.ts';

export function observePage(headers:Headers) {
  const path=headers.get('x-kinnso-crawl-page');
  if (!path || !path.startsWith('/') || path.startsWith('//')) return;
  try {
    const request=new Request('https://kinnso-os.vercel.app'+path,{headers});
    const row=crawlerEvent(request);
    if(row)observeDiscovery(request,[row]);
  } catch { /* Malformed headers must not affect rendering. */ }
}

// Schedule only the allowlisted projection. Do not close over the incoming request.
export function observeDiscovery(request: Request, events:DiscoveryEvent[]):void {
  try {
    if(!measurable(request,process.env))return;
    const rows=safeEvents(events);
    if(rows)after(async()=>{await sendCounters(rows,process.env);});
  } catch { /* Measurement failure cannot block a public response. */ }
}
