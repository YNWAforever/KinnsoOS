import test from 'node:test';import assert from 'node:assert/strict';
let prepare;try{({prepareLegacyAuthCallback:prepare}=await import('../lib/auth/legacy-callback.ts'));}catch{}
test('legacy callback delegates exchange internally and binds locale without losing flow or code',()=>{const request=new Request('https://kinnso-os.vercel.app/zh-hk/auth/callback?code=one-time-fixture&flow=recovery&next=%2Fzh-hk%2Fstudio');const result=prepare(request,'zh-hk');const url=new URL(result.url);assert.equal(url.pathname,'/auth/callback');assert.equal(url.searchParams.get('locale'),'zh-HK');assert.equal(url.searchParams.get('next'),'/zh-HK/studio');assert.equal(url.searchParams.get('flow'),'recovery');assert.equal(url.searchParams.get('code'),'one-time-fixture');});
test('legacy callback keeps verified native return validation and defaults to studio',()=>{for(const next of ['https://outside.test','//outside.test','/en/auth/callback','/en/../admin']){const result=prepare(new Request('https://kinnso-os.vercel.app/en/auth/callback?'+new URLSearchParams({next})),'en');assert.equal(new URL(result.url).searchParams.get('next'),'/en/trips');}assert.equal(new URL(prepare(new Request('https://kinnso-os.vercel.app/en/auth/callback'),'en').url).searchParams.get('next'),'/en/studio');});
test('ambiguous callback credentials, unsupported locales and mutation methods cannot be delegated',()=>{for(const query of ['code=a&code=b','token_hash=a&token_hash=b','flow=recovery&flow=sign-in','next=/en/studio&next=/en/trips','code=a&token_hash=b'])assert.equal(prepare(new Request('https://kinnso-os.vercel.app/en/auth/callback?'+query),'en'),null);assert.equal(prepare(new Request('https://kinnso-os.vercel.app/fr/auth/callback'),'fr'),null);assert.equal(prepare(new Request('https://kinnso-os.vercel.app/en/auth/callback',{method:'POST'}),'en'),null);});

const id='11111111-1111-4111-8111-111111111111';
function forwarded(locale,next){
 const query=new URLSearchParams({flow:'recovery',type:'recovery',token_hash:'fixture',locale:'en',...(next?{next}:{})});
 const result=prepare(new Request('https://app.test/'+locale+'/auth/callback?'+query),locale);
 const params=new URL(result.url).searchParams;
 assert.equal(params.get('token_hash'),'fixture');
 assert.equal(params.get('locale'),locale==='zh-hk'?'zh-HK':'en');
 return params.get('next');
}
test('mixed-language email callbacks retain a public task or map the full private alias',()=>{
 for(const locale of ['ja','ko','th','zh-cn','zh-tw']){
  assert.equal(forwarded(locale),'/en/studio?fromLocale='+locale);
  assert.equal(forwarded(locale,'/zh-hk/merchants/dashboard/bookings?company='+id+'#open'),'/zh-HK/merchant?company='+id+'&section=bookings#open');
  assert.equal(forwarded('zh-hk','/'+locale+'/admin/merchants/'+id+'?view=users&id=bad'),'/en/ops?view=merchants&id='+id+'&fromLocale='+locale);
  assert.equal(forwarded(locale,'/studio/guides/'+id+'/edit?tab=edit'),'/en/studio/guides/'+id+'/edit?tab=edit&fromLocale='+locale);
  assert.equal(forwarded('en','/'+locale+'/g/'+id+'?bookmark=1'),'/'+locale+'/g/'+id+'?bookmark=1');
  assert.equal(forwarded('en','/'+locale+'/feed?q=walk'),'/'+locale+'/explore?q=walk');
 }
 assert.equal(forwarded('en','/zh-hk/merchants/dashboard/experiences/'+id+'/availability?mode=edit&filter=one&filter=two'),'/zh-HK/merchant?mode=availability&filter=one&filter=two&section=experiences&experience='+id);
 assert.equal(forwarded('zh-hk','/requests?tab=past'),'/zh-HK/requests?tab=past');
 assert.equal(forwarded('zh-hk','/en/admin/bookings?filter=all'),'/en/ops?filter=all&view=bookings');
});
