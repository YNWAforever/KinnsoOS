import test from 'node:test';
import assert from 'node:assert/strict';
import {homeSummaryFromReads} from '../lib/account/home-summary.ts';

const requests=(items)=>/* payload */ ({ok:true,data:{items,hasMore:false}});
const upcoming=(items)=>({ok:true,data:{items}});
const inbox=(unreadCount)=>({ok:true,data:{items:[],unreadCount}});

test('home summary counts only actionable request states and clamps the unread value',()=>{
  const summary=homeSummaryFromReads(
    requests([{status:'awaiting_payment'},{status:'awaiting_payment'},{status:'requested'},{status:'paid'},{status:'declined'},null,'bad']),
    upcoming([]),
    inbox(3.9),
  );
  assert.deepEqual(summary,{paymentDue:2,pending:1,unread:3,upcoming:null});
});

test('home summary never invents counts from malformed or failed payloads',()=>{
  for(const requestBody of [null,{}, {data:null}, {data:{items:null}}, {ok:false,code:'UNAVAILABLE'}]){
    assert.deepEqual(homeSummaryFromReads(requestBody,null,null),{paymentDue:0,pending:0,unread:0,upcoming:null});
  }
  assert.equal(homeSummaryFromReads(null,null,inbox(-1)).unread,0);
  assert.equal(homeSummaryFromReads(null,null,inbox(Number.NaN)).unread,0);
});

test('the first upcoming trip is exposed only with its required display fields',()=>{
  const summary=homeSummaryFromReads(null,upcoming([
    {guideTitle:'A quiet Kyoto weekend',startsOn:'2026-12-01',daysUntil:18,private:'never rendered'},
    {guideTitle:'Second',startsOn:'2026-12-08'},
  ]),null);
  assert.deepEqual(summary.upcoming,{guideTitle:'A quiet Kyoto weekend',startsOn:'2026-12-01',daysUntil:18});
  assert.equal(homeSummaryFromReads(null,upcoming([{guideTitle:'Missing date'}]),null).upcoming,null);
  assert.equal(homeSummaryFromReads(null,upcoming([{startsOn:'2026-12-01'}]),null).upcoming,null);
});
