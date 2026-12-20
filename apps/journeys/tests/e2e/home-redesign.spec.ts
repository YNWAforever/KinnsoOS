import {test,expect} from '@playwright/test';

async function emptyCatalog(page:import('@playwright/test').Page){
  await page.route('**/api/catalog',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({status:'ready',items:[],hasMore:false,query:{page:1,pageSize:12,q:'',city:''}})}));
}

for(const locale of ['en','zh-HK'] as const){
  const zh=locale==='zh-HK';
  const copy={
    hero:zh?'跟著熟悉當地的人旅行。':'Travel with someone who knows the place.',
    search:zh?'城市、國家或興趣':'City, country or interest',
    find:zh?'尋找攻略':'Find guides',
    plan:zh?'用 Studio 規劃行程':'Plan with Studio',
    signIn:zh?'登入':'Sign in',
    empty:zh?'暫未有已發布攻略。':'No published guides yet.',
    requests:zh?'預訂':'Requests',
  };
  test('cold direct Connect AI waits for hydration '+locale,async({page})=>{
    let placeRequests=0;
    page.on('request',request=>{if(new URL(request.url()).pathname==='/api/places')placeRequests++;});
    let release!:()=>void;
    const scriptsReady=new Promise<void>(resolve=>{release=resolve;});
    await page.route(/\/_next\/static\/.*\.js(?:\?|$)/,async route=>{
      await scriptsReady;
      await route.continue();
    });
    const example=page.getByTestId('agent-example');
    const file=page.getByTestId('agent-file');
    const json=page.getByTestId('agent-json');
    const preview=page.getByTestId('agent-preview');
    const copyUrl=page.getByRole('button',{name:zh?'複製網址':'Copy URL'});
    const copyConfig=page.getByRole('button',{name:zh?'複製設定':'Copy configuration'});
    try {
      await page.goto('/'+locale+'/connect-ai',{waitUntil:'commit'});
      await expect(example).toBeVisible({timeout:20000});
      await expect(example).toBeDisabled();
      await expect(file).toBeDisabled();
      await expect(json).toBeDisabled();
      await expect(page.getByTestId('agent-import')).toBeDisabled();
      await expect(copyUrl).toBeDisabled();
      await page.locator('main summary').click();
      await expect(copyConfig).toBeDisabled();
      await expect(page.locator('main :is(button,input,textarea,select):enabled')).toHaveCount(0);
      await expect(page.locator('main [aria-busy="true"]')).toBeVisible();
      await page.locator('nav a[href="/'+locale+'"]').click({trial:true});
      await page.locator('main a[href^="/'+locale+'/sign-in"]').click({trial:true});
      for(const kind of ['trip','guide']){
        const link=page.locator('a[href="/skills/kinnso-'+kind+'/SKILL.md"]');
        await expect(link).toHaveAttribute('download','kinnso-'+kind+'.md');
        await link.click({trial:true});
      }
    } finally {
      release();
    }
    await expect(example).toBeEnabled({timeout:20000});
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    await expect(file).toBeEnabled();
    await expect(json).toBeEditable();
    await expect(copyUrl).toBeEnabled();
    await expect(copyConfig).toBeEnabled();
    await expect(page.getByTestId('agent-import')).toBeDisabled();
    await example.click();
    await expect(preview).toContainText(zh?'台北夜市散步':'An evening in Taipei');
    await expect(preview.getByRole('heading',{name:zh?'台北夜市散步':'An evening in Taipei'})).toBeVisible();
    await expect(preview.locator('pre')).toHaveCount(0);
    await expect(preview.getByTestId('proposal-summary')).toContainText(zh?'逛一逛夜市，途中預留時間休息。':'A short market visit with time for a break.');
    await expect(preview.getByTestId('proposal-stop')).toHaveCount(1);
    await expect(preview.getByTestId('proposal-stop')).toContainText(zh?'饒河夜市':'Raohe Night Market');
    await expect(preview.getByRole('link',{name:zh?'未經核實的助手參考':'Unverified assistant reference'})).toBeVisible();
    await expect(preview.getByRole('checkbox',{name:zh?'我已審閱這個版本。':'I reviewed this version.'})).toBeVisible();
    await expect(preview.getByTestId('agent-handoff')).toHaveAttribute('aria-disabled','true');
    expect(placeRequests).toBe(0);

    const draft={...JSON.parse(await json.inputValue()),title:'First file import'};
    const chooser=page.waitForEvent('filechooser');
    await file.press('Enter');
    await (await chooser).setFiles({name:'trip.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(draft))});
    await expect(preview).toContainText(draft.title);
    await expect(file).toHaveValue('');
  });

  test('home is a clear guest entry with no demo scaffolding '+locale,async({page})=>{
    await emptyCatalog(page);
    await page.goto('/'+locale);
    await expect(page.getByRole('heading',{level:1})).toContainText(copy.hero);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByLabel(copy.search,{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:copy.find,exact:true})).toBeVisible();
    await expect(page.getByRole('link',{name:copy.plan,exact:true})).toHaveAttribute('href','/'+locale+'/workroom/plan');
    await expect(page.getByRole('link',{name:copy.signIn,exact:true})).toBeVisible();
    await expect(page.getByText(copy.empty,{exact:true})).toBeVisible();
    await expect(page.locator('.k-mode')).toHaveCount(0);
    await expect(page.locator('.os-handoff')).toHaveCount(0);
    await expect(page.getByRole('link',{name:/Open explicit demo|開啟明示示範/})).toHaveCount(0);
    await expect(page.getByText(/Task templates|任務範本|All traveller tasks|所有旅人任務/)).toHaveCount(0);
    await expect(page.locator('.k-quick-destinations')).toHaveCount(0);
    await expect(page.getByText(/Booking and payments are currently unavailable|訂位及付款目前尚未提供/)).toHaveCount(0);
    await page.setViewportSize({width:390,height:900});
    await page.reload();
    await expect(page.getByRole('heading',{level:1})).toContainText(copy.hero);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.locator('.k-bottom-nav a')).toHaveCount(4);
    await page.screenshot({path:test.info().outputPath('home-guest-'+locale+'.png'),fullPage:true});
  });

  test('guest search and requests intent go to real routes '+locale,async({page})=>{
    await emptyCatalog(page);
    await page.goto('/'+locale);
    await page.getByLabel(copy.search,{exact:true}).fill('Kyoto');
    await page.getByRole('button',{name:copy.find,exact:true}).click();
    await page.waitForURL('**/'+locale+'/explore?q=Kyoto');
    await page.goto('/'+locale);
    await page.getByRole('link',{name:copy.requests,exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/'+locale+'/sign-in'&&url.searchParams.get('next')==='/'+locale+'/requests');
  });
}
