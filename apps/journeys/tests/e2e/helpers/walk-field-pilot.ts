import {expect,type Page} from '@playwright/test';
import {createHash,randomUUID} from 'node:crypto';
import type {OpsPilotCommand, OpsPilotSnapshot, PilotSelfSnapshot} from '../../../lib/contracts/pilot';
import type {WalkMarket} from '../../../lib/pilot/walk-field';

const origin=process.env.WALK_HOSTED==='1' ? process.env.WALK_JOURNEYS_ORIGIN! : 'http://127.0.0.1:3495';
const markets:WalkMarket[]=['west-kowloon','xinyi'];
const id=process.env.WALK_REHEARSAL_RUN!;
const digest=(value:string)=>createHash('sha256').update(id+value).digest('hex');
const notices={participationNoticeVersion:'synthetic-1',privacyNoticeVersion:'privacy-1',contentConsentVersion:'rights-1',participationNoticeDigest:digest('participation'),privacyNoticeDigest:digest('privacy'),contentConsentDigest:digest('rights')};

export function fieldPilot(operator:Page) {
  let snapshot:OpsPilotSnapshot;
  const to=new Date(Date.now()-86400000).toISOString().slice(0,10),from=new Date(Date.now()-14*86400000).toISOString().slice(0,10);
  const slots=new Map<string,string>();
  const invites=new Map<string,string>();
  async function send(command:OpsPilotCommand,requestId=randomUUID()) {
    const response=await operator.request.post('/api/ops/pilot',{headers:{Origin:origin},data:{requestId,command}});
    expect(response.status(),`Operations ${command.type}: ${response.ok()?'':await response.text()}`).toBe(200);
    const {data}=await response.json(); snapshot=data.snapshot; return data;
  }
  async function member(page:Page,command:Record<string,unknown>):Promise<PilotSelfSnapshot> {
    const requestId=randomUUID();const response=await page.request.post('/api/pilot',{headers:{Origin:origin},data:{requestId,command:{...command,requestId}}});
    expect(response.status(),`Participant ${command.type}: ${response.ok()?'':await response.text()}`).toBe(200);
    return (await response.json()).data.snapshot;
  }
  const rev=()=>snapshot.run!.revision;
  const setStatus=(status:'paused'|'recruiting'|'running'|'completed')=>send({type:'setRunStatus',id,expectedRevision:rev(),status,reason:'Synthetic field pilot rehearsal'});
  const assign=(name:string,market:WalkMarket,branch:string|null=null)=>send({type:'assignWalkMarket',runId:id,participantId:slots.get(name)!,market,branch,expectedRevision:rev()});
  async function setup() {
    await send({type:'createRun',runType:'walk',id,name:'Field walk '+id,dataClassification:'synthetic',candidateReleaseSha:process.env.WALK_CANDIDATE!,environmentOrigin:origin});
    await send({type:'configureRun',id,expectedRevision:rev(),...notices,syntheticRehearsalRunId:null,coordinatorReference:'synthetic-owner',supportOwnerReference:'synthetic-support',privacyOwnerReference:'synthetic-privacy',alertOwnerReference:'synthetic-alert',privateChannelReference:'synthetic-channel'});
    if (Object.hasOwn(snapshot.walk??{},'fieldPlan') && /^[a-f0-9]{40}$/.test(process.env.WALK_CANDIDATE!)) {
      await send({type:'configureDistrictFieldPlan',runId:id,firstDay:from,minimumUnaided:4,criteriaRef:'synthetic-field-review',expectedRevision:rev()});
      expect(snapshot.walk?.fieldPlan).toMatchObject({from,to,minimumUnaided:4});
    }
    for (const name of ['creator1','creator2','creator3','creator4','merchant','traveller']) {
      const slot=randomUUID();slots.set(name,slot);
      const role=name==='merchant'||name==='traveller'?name:'creator';
      await send({type:'addParticipant',id:slot,runId:id,role,cohortRole:`required_${role}`,displayLabel:name});
      const selected=role==='creator'?[markets[Number(name.slice(-1))<=2?0:1]]:markets;
      for(const market of selected) await assign(name,market);
    }
    expect(snapshot.readiness.readyToBegin).toBe(true);
    await setStatus('recruiting');
    for (const [name,slot] of slots) {
      const record=snapshot.participants.find(p=>p.id===slot)!;
      const data=await send({type:'createInvite',id:randomUUID(),participantId:slot,expectedRevision:record.revision,expiresInHours:1});
      invites.set(name,data.inviteCode);
    }
    await setStatus('running');
  }
  async function enroll(page:Page,name:string) {
    const claim=await member(page,{type:'claimInvite',code:invites.get(name)});
    expect(claim.participant?.id).toBe(slots.get(name));
    const consent=await member(page,{type:'acceptConsent',noticeVersion:notices.participationNoticeVersion,noticeDigest:notices.participationNoticeDigest,privacyNoticeVersion:notices.privacyNoticeVersion,privacyNoticeDigest:notices.privacyNoticeDigest});
    await send({type:'setParticipantStatus',id:slots.get(name)!,expectedRevision:consent.participant!.revision!,status:'active',reason:'Rehearsal consent accepted'});
  }
  async function review(page:Page,title:string,guideId:string,market:string,locale:string,first:boolean) {
    await expect(page.getByRole('button',{name:'Publish structured version'})).toBeEnabled();
    if(first) {
      const submitted=await member(page,{type:'submitContentIntake',intake:{title,destination:market,authoredLocale:locale,sourceSummary:'Synthetic authored walk',sourceUrls:[],rightsBasis:'original',rightsEvidenceReference:'ref:'+guideId,authorConsentVersion:notices.contentConsentVersion,authorConsentDigest:notices.contentConsentDigest,coverRightsConfirmed:null,coverRightsEvidenceReference:null}});
      await send({type:'bindGuide',guideId,intakeId:submitted.intake!.id,expectedRevision:submitted.intake!.revision});
    }else{
      snapshot=(await (await operator.request.get('/api/ops/pilot?runId='+id)).json()).data;
    }
    const intake=snapshot.contentIntakes.find(i=>i.guideId===guideId)!;
    await send({type:'reviewContentIntake',id:intake.id,expectedRevision:intake.revision,decision:'approve',expectedDraftRevision:intake.currentDraftRevision!,expectedContentDigest:intake.currentContentDigest!,reason:'Reviewed exact saved three-stop draft'});
  }
  async function bind(name:string,market:WalkMarket,publicationId:string) {
    await send({type:'bindWalkApproval',runId:id,participantId:slots.get(name)!,market,publicationId,expectedRevision:rev()});
  }
  async function close(traveller:Page, west:string, replacement:string, xinyi:string) {
    await setStatus('paused');
    const paused=await (await traveller.request.get('/api/pilot')).json();expect(paused.data.walkAssignments).toEqual([]);
    await setStatus('running');
    await operator.goto('/en/ops?view=pilot&id='+id);
    await expect(operator.getByRole('heading',{name:'Walk pilot markets'})).toBeVisible();
    for(const market of markets){
      const result=await operator.request.get(`/api/ops/pilot-report?runId=${id}&from=${from}&to=${to}`);
      expect(result.status()).toBe(200);
      const {data:reviewed}=await result.json();
      expect(reviewed.markets.find((row:{market:string})=>row.market===market)).toMatchObject({fieldCheckedWalks:market==='xinyi'?2:1,openRouteProblems:0,openConnectorProblems:0,window:{districtDaySaves:0,districtSecondWalkStarts:0,districtSecondWalkStartRate:null}});
      const command:OpsPilotCommand={type:'decideWalkMarket',runId:id,expectedRevision:rev(),reportDigest:reviewed.reportDigest,market,decision:market==='xinyi'?'continue':'revise',reason:'Synthetic field evidence for '+market,from,to};
      if(snapshot.walk?.fieldPlan) {
        const row=(editionId:string,observedUnaided:number,reportedUnaided:number)=>({editionId,observedUnaided,reportedUnaided,observedAssisted:0,observedDidNotReach:0,reportedAssisted:0,reportedDidNotReach:0});
        command.fieldReview={summary:{schemaVersion:1,runId:id,releaseSha:snapshot.run!.candidateReleaseSha,market,from,to,
          editions:market==='xinyi'?[row(xinyi,4,0)]:[row(west,2,1),row(replacement,1,0)],withdrawn:1,missed:1,unresolved:0},openCritical:0,actionOwner:'synthetic-ops'};
        const rejectedReview={...command,decision:'continue',fieldReview:{...command.fieldReview,openCritical:market==='xinyi'?1:0}};
        const rejected=await operator.request.post('/api/ops/pilot',{headers:{Origin:origin},data:{requestId:randomUUID(),command:rejectedReview}});
        expect(rejected.status()).toBe(409);
      }
      for(const stale of [{...command,reportDigest:'0'.repeat(64)},{...command,expectedRevision:rev()-1}]) {
        const rejected=await operator.request.post('/api/ops/pilot',{headers:{Origin:origin},data:{requestId:randomUUID(),command:stale}});
        expect(rejected.status()).toBe(409);
      }
      await operator.reload();
      const section=operator.locator('section').filter({has:operator.getByRole('heading',{level:4,name:market==='xinyi'?'Xinyi':'West Kowloon',exact:true})}).last();
      if(command.fieldReview){
        await section.getByLabel('Field summary JSON').setInputFiles({name:'field.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(command.fieldReview.summary))});
        await expect(section.getByRole('table',{name:'Arrivals by edition'})).toBeVisible();
        await section.getByLabel('Open access-critical cases verified against case list').fill('0');
        await section.getByLabel('Next action owner reference').fill(command.fieldReview.actionOwner);
      }
      await section.getByLabel('Market decision').selectOption(command.decision);
      await section.getByLabel('Decision reason').fill(command.reason);
      await section.getByRole('button',{name:'Record market decision'}).click();
      const submitted=operator.waitForResponse(response=>response.url().endsWith('/api/ops/pilot') && response.request().method()==='POST');
      await operator.getByRole('dialog').getByRole('button',{name:'Confirm',exact:true}).click();
      const receipt=await submitted;
      expect(receipt.status()).toBe(200);
      const {requestId,command:confirmed}=receipt.request().postDataJSON();
      snapshot=(await receipt.json()).data.snapshot;
      const original=snapshot.walk!.decisions.find(d=>d.market===market)!;
      if(command.fieldReview) {
        expect(original.snapshot.fieldEvidence).toEqual({...command.fieldReview,plan:snapshot.walk!.fieldPlan});
        const link=operator.locator('a[download="'+id+'-'+market+'.json"]');
        const href=await link.getAttribute('href');
        expect(JSON.parse(decodeURIComponent(href!.split(',')[1]))).toEqual(original);
      }
      expect(original.snapshot.reportDigest).toBe(reviewed.reportDigest);
      expect(original.snapshot.markets.find(m=>m.market===market)?.window).toEqual(reviewed.markets.find((m:{market:string})=>m.market===market).window);
      await send(confirmed,requestId);
      expect(snapshot.walk!.decisions.find(d=>d.market===market)).toEqual(original);
    }
    expect(snapshot.readiness.executionComplete).toBe(true);
    await setStatus('completed'); expect(snapshot.run?.status).toBe('completed');
    await operator.reload();
    await expect(operator.getByRole('link',{name:'Export recorded decision'})).toHaveCount(2);
    return snapshot.walk!.decisions;
  }
  return {setup,enroll,review,bind,assign,close};
}
