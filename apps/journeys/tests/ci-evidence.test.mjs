import {test} from 'node:test';
import assert from 'node:assert/strict';
const evidence=await import('../scripts/ci-evidence.mjs').catch(()=>({}));

test('CI summary records actual Node counts, never raw output or secrets',()=>{
 assert.equal(typeof evidence.summarizeCheck,'function');
 const report=evidence.summarizeCheck('unit',0,'secret=DO_NOT_PUBLISH\n# tests 3\n# pass 2\n# fail 0\n# skipped 1\n# cancelled 0\n# todo 0\n','a'.repeat(40));
 assert.deepEqual(report.counts,{passed:2,failed:0,skipped:1,cancelled:0,todo:0});
 assert.equal(report.result,'PASS');assert.equal(report.signedInProductionAcceptance,'NOT_RUN');
 assert.equal(JSON.stringify(report).includes('DO_NOT_PUBLISH'),false);
});

test('a zero exit without completed counts, interrupted tests or failing command cannot be a pass',()=>{
 assert.equal(typeof evidence.summarizeCheck,'function');
 for(const [code,text] of [[0,'running…'],[1,'# pass 2\n# fail 0\n# skipped 0\n# cancelled 0\n# todo 0'],[0,'# pass 2\n# fail 0\n# skipped 0\n# cancelled 1\n# todo 0']]){
  assert.notEqual(evidence.summarizeCheck('unit',code,text,'b'.repeat(40)).result,'PASS');
 }
});

test('browser counts are actual results, opposing capability skips stay separate',()=>{
 assert.equal(typeof evidence.summarizeCheck,'function');
 const report=evidence.summarizeCheck('browser',0,'\u001b[32m  1 skipped\n  43 passed (2.8m)\u001b[0m','c'.repeat(40));
 assert.deepEqual(report.counts,{passed:43,failed:0,skipped:1,cancelled:0,todo:0});
 assert.equal(report.result,'PASS');assert.throws(()=>evidence.summarizeCheck('browser',0,'43 passed (2.8m)','old-head'));
});

test('mailbox delivery evidence requires all four actual local flow completions and retains no mail or token', () => {
 const flows = ['sign-up:en', 'recovery:en', 'sign-up:zh-HK', 'recovery:zh-HK'];
 const output = flows.map(flow => 'LOCAL_MAILBOX_FLOW_PASS ' + flow).join('\n') + '\n  4 passed (21s)\nSECRET_TOKEN_MUST_NOT_LEAK';
 const report = evidence.summarizeCheck('auth-mailbox', 0, output, 'd'.repeat(40));
 assert.equal(report.result, 'PASS');
 assert.equal(report.mailboxDeliveryAcceptance, 'isolated_smtp_capture_only');
 assert.equal(report.signedInProductionAcceptance, 'NOT_RUN');
 assert.equal(JSON.stringify(report).includes('SECRET_TOKEN_MUST_NOT_LEAK'), false);
 for (const incomplete of [output.replace('LOCAL_MAILBOX_FLOW_PASS recovery:en', ''), output + '\nLOCAL_MAILBOX_FLOW_PASS sign-up:en', output.replace('4 passed', '3 passed')]) {
  assert.equal(evidence.summarizeCheck('auth-mailbox', 0, incomplete, 'd'.repeat(40)).result, 'INVALID_EVIDENCE');
 }
 assert.equal(evidence.summarizeCheck('auth-mailbox', 1, output, 'd'.repeat(40)).result, 'FAIL');
});
test('pilot-interest browser evidence requires a passing spec and clean output', async ()=>{
 const {renewedDraftPilotInterestNotice:notice}=await import('../lib/pilot-interest/notice.ts');
 const pass='  ✓  2 [chromium] › tests/e2e/pilot-interest.spec.ts:27:1 › local acceptance (8.3s)';
 const summary='  2 passed (21s)';
 const result=output=>evidence.summarizeCheck('browser',0,output,'e'.repeat(40),{pilotInterest:true}).result;
 for(const marker of ['✓','ok']) assert.equal(result(pass.replace('✓',marker)+'\n'+summary),'PASS');
 for(const output of [summary,pass.replace('✓','-')+'\n'+summary,
  ...['\0',notice.paragraphs.en[2],notice.digest,'interest-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee','member@example.test']
   .map(leak=>pass+'\n'+summary+'\n'+leak)]){
  assert.equal(result(output),'INVALID_EVIDENCE');
 }
});
