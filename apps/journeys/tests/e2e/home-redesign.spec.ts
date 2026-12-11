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
