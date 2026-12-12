import {test, expect} from '@playwright/test';

const languages = [
  {locale:'ja', name:'日本語', contact:'お問い合わせ', script:/[ぁ-んァ-ン]/},
  {locale:'ko', name:'한국어', contact:'문의하기', script:/[가-힣]/},
  {locale:'th', name:'ไทย', contact:'ติดต่อเรา', script:/[ก-๙]/},
  {locale:'zh-cn', name:'简体中文', contact:'联系我们', script:/[\u3400-\u9fff]/},
  {locale:'zh-tw', name:'繁體中文（台灣）', contact:'聯絡我們', script:/[\u3400-\u9fff]/},
];

for (const language of languages) {
  test('public translations can be read from the homepage and merchant alias: '+language.locale, async ({page}) => {
    const {locale, name, contact, script} = language;
    await page.setViewportSize({width:390, height:844});
    await page.goto('/en');
    const menu = page.locator('footer .public-entry-languages');
    await menu.locator('summary').click();
    await menu.getByRole('link',{name,exact:true}).click();
    await expect(page).toHaveURL('/'+locale);
    await expect(page.locator('html')).toHaveAttribute('lang',locale);
    await expect(page.getByRole('heading',{level:1})).toHaveText(script);
    await page.getByRole('contentinfo').getByRole('link',{name:contact,exact:true}).click();
    await expect(page).toHaveURL('/'+locale+'/contact');
    await expect(page.locator('main a[href="mailto:business@kinnso.ai"]')).toBeVisible();

    await page.goto('/'+locale+'/for-merchants');
    await expect(page).toHaveURL('/'+locale+'/for-business');
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute('href','https://kinnso-os.vercel.app/'+locale+'/for-business');
    await expect(page.locator('main')).toContainText(script);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
    await page.goto('/'+locale+'/legal/creator-terms');
    await expect(page.locator('main h2').first()).toHaveText(script);
    const original = page.locator('main details').filter({has:page.locator('[lang="en"]')});
    await original.locator('summary').click();
    await expect(original.getByText('Who these terms cover',{exact:true})).toBeVisible();
  });
}
