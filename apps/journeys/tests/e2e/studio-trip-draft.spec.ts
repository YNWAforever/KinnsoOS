import {test,expect,type BrowserContext,type Page} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {analyticsConsentDecisionKey,analyticsConsentVersionKey} from '../../lib/telemetry/events';
import {journeyTrackingKeys} from '../../lib/journey-flow/consent';
import {BOOKING_DATE_HINT_KEY} from '../../lib/trips/booking-date-hint';

async function openPlanner(page:Page,locale='en'){
 await page.goto('/'+locale);
 await page.getByRole('link',{name:locale==='en'?'Plan with Studio':'用 Studio 規劃行程',exact:true}).click();
 await page.getByRole('textbox',{name:locale==='en'?'What would you like to work on?':'想去哪裏、寫甚麼，或讓旅客找到你的店？'}).fill(locale==='en'?'Plan my trip PRIVATE_PLANNING_REQUEST':'規劃行程 PRIVATE_PLANNING_REQUEST');
 await page.getByRole('button',{name:locale==='en'?'Start a conversation':'開始聊聊'}).click();
 await page.getByRole('button',{name:locale==='en'?'Review brief':'檢視 brief',exact:true}).click();
 await page.getByRole('button',{name:locale==='en'?'Prepare a trip draft':'整理成行程草稿',exact:true}).click();
 await expect(page.getByRole('textbox',{name:locale==='en'?'Trip title':'行程標題',exact:true})).toBeVisible();
}
async function fillPlanner(page:Page){
 await page.getByRole('textbox',{name:'Trip title',exact:true}).fill('Harbour weekend');
 await page.getByLabel('Start date (optional)',{exact:true}).fill('2026-11-07');
 await page.getByRole('textbox',{name:'Time zone',exact:true}).fill('Asia/Hong_Kong');
 await page.getByRole('textbox',{name:'Stops, one per line',exact:true}).fill('Harbour\nCoffee');
 await page.getByRole('textbox',{name:'Trip note (optional)',exact:true}).fill('PRIVATE_TRIP_NOTE');
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await expect(page.getByRole('region',{name:'Itinerary preview',exact:true})).toContainText('Harbour');
}
async function addDay(page:Page,number:number,title:string,stops:string,locale='en'){
 await page.getByRole('button',{name:locale==='en'?'Add day':'加入一天',exact:true}).click();
 const day=page.getByRole('group',{name:locale==='en'?`Day ${number}`:`第 ${number} 天`,exact:true});
 await day.getByRole('textbox',{name:locale==='en'?'Day title':'當日標題',exact:true}).fill(title);
 await day.getByRole('textbox',{name:locale==='en'?'Stops, one per line':'站點，每行一個',exact:true}).fill(stops);
 return day;
}
async function stored(page:Page):Promise<any[]>{return page.evaluate(async()=>{
 if(!(await indexedDB.databases()).some(db=>db.name==='kinnso_guest_drafts_v1'))return[];
 return new Promise((resolve,reject)=>{const request=indexedDB.open('kinnso_guest_drafts_v1',1);request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,get=db.transaction('trips').objectStore('trips').getAll();get.onsuccess=()=>{db.close();resolve(get.result)};get.onerror=()=>{db.close();reject(get.error)};};});
});}
async function holdNextDraftOpen(page:Page){
 await page.evaluate(()=>{
  const open=indexedDB.open.bind(indexedDB),close=IDBDatabase.prototype.close;let held=false;
  (window as any).tripOpenReady=false;(window as any).tripOpenClosed=false;
  IDBDatabase.prototype.close=function(){if(this.name==='kinnso_guest_drafts_v1')(window as any).tripOpenClosed=true;return close.call(this);};
  indexedDB.open=function(name,...args){
   const request=open(name,...args);if(name!=='kinnso_guest_drafts_v1'||held)return request;held=true;
   return new Proxy(request,{
    get(target,key){const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;},
    set(target,key,value){
     if(key==='onsuccess'){target.onsuccess=event=>{(window as any).releaseTripOpen=()=>value.call(target,event);(window as any).tripOpenReady=true;};return true;}
     return Reflect.set(target,key,value,target);
    },
   });
  };
 });
}

function showSavedTrips(page:Page,en=true){
 return page.getByRole('button',{name:en?'Show saved trips':'顯示已儲存的行程',exact:true});
}
function continueEditing(page:Page,title:string,en=true){
 return page.getByRole('button',{name:(en?'Continue editing':'繼續編輯')+' · '+title,exact:true}).click();
}
function reviewForImport(page:Page,title:string,en=true){
 return page.getByRole('button',{name:(en?'Review for account import':'核對匯入帳戶')+' · '+title,exact:true}).click();
}

test('signed-out trips reveal device details only on request and keep editing separate from import',async({page})=>{
 const imports:string[]=[];
 page.on('request',request=>{
  if(new URL(request.url()).pathname==='/api/trips/import')imports.push(request.method());
 });
 await openPlanner(page);
 await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.'}).check();
 await page.getByRole('button',{name:'Save itinerary on this device'}).click();
 await expect(page.getByTestId('guest-save-state')).toContainText('Device draft saved');
 const [original]=await stored(page);
 const renamed='Quiet harbour weekend';
 const reveal=async(title:string)=>{
  await page.goto('/en/trips');
  const heading=page.getByRole('heading',{name:'Saved on this device',exact:true});
  await expect(heading).toBeVisible();
  const signIn=page.getByRole('main').getByRole('link',{name:'Sign in',exact:true});
  await expect(signIn).toHaveAttribute('href','/en/sign-in?next=%2Fen%2Ftrips');
  await expect(heading.or(signIn)).toHaveText(['Saved on this device','Sign in']);
  await expect(showSavedTrips(page)).toBeEnabled();
  await expect(page.locator('body')).not.toContainText(title);
  await showSavedTrips(page).click();
  const row=page.getByRole('listitem').filter({has:page.getByText(title,{exact:true})});
  await expect(row.getByText('1 day · 2026-11-07',{exact:true})).toBeVisible();
  for(const action of ['Continue editing','Review for account import'])
   await expect(row.getByRole('button',{name:action+' · '+title,exact:true})).toBeVisible();
 };
 await reveal('Harbour weekend');
 await continueEditing(page,'Harbour weekend');
 await page.getByRole('textbox',{name:'Draft trip title',exact:true}).fill(renamed);
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByText(renamed,{exact:true})).toBeVisible();
 expect(await stored(page)).toMatchObject([{id:original.id,ownerId:original.ownerId,title:renamed}]);
 expect(imports).toEqual([]);
 await continueEditing(page,renamed);
 await expect(page.getByRole('heading',{name:'Device-only draft',exact:true})).toBeFocused();
 await reveal(renamed);
 await reviewForImport(page,renamed);
 await expect(page.getByRole('link',{name:'Sign in and return to preview'})).toHaveAttribute('href','/en/sign-in?next=%2Fen%2Ftrips');
 expect(imports).toEqual([]);
});

for(const locale of ['en','zh-HK'])test(`empty device draft results acknowledge loading and completion in ${locale}`,async({page})=>{
 await page.goto('/'+locale+'/trips');
 const button=showSavedTrips(page,locale==='en');
 const status=page.getByRole('status',{name:locale==='en'?'Local import status':'本機匯入狀態',exact:true});
 await holdNextDraftOpen(page);
 await button.click();
 await expect.poll(()=>page.evaluate(()=>(window as any).tripOpenReady)).toBe(true);
 await expect(status).toContainText(locale==='en'?'Reading saved device drafts':'正在讀取已保存的裝置草稿');
 await expect(button).toBeDisabled();
 await page.evaluate(()=>(window as any).releaseTripOpen());
 await expect(status).toContainText(locale==='en'?'No device drafts saved in this browser yet.':'此瀏覽器暫未保存裝置草稿。');
 await expect(button).toBeEnabled();
 expect(await stored(page)).toEqual([]);
});

for(const locale of ['en','zh-HK'])test(`saved stop timing validates, moves, reopens and clears in ${locale}`,async({page})=>{
 const en=locale==='en';await page.setViewportSize({width:en?390:320,height:850});await openPlanner(page,locale);
 const title=en?'Scheduled weekend':'有時間的週末',apiPosts:string[]=[];
 page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname.startsWith('/api/'))apiPosts.push(request.url());});
 await page.getByRole('textbox',{name:en?'Trip title':'行程標題',exact:true}).fill(title);
 await page.getByRole('textbox',{name:en?'Time zone':'時區',exact:true}).fill('Asia/Hong_Kong');
 await page.getByRole('textbox',{name:en?'Stops, one per line':'站點，每行一個',exact:true}).fill(en?'Harbour\nCoffee':'海旁\n咖啡店');
 await page.getByRole('textbox',{name:en?'Trip note (optional)':'行程筆記（可選）',exact:true}).fill('PRIVATE_TIMING_NOTE');
 await addDay(page,2,en?'Second day':'第二天',en?'Market':'市集',locale);
 await page.getByRole('button',{name:en?'Review itinerary':'檢視行程',exact:true}).click();
 await page.getByRole('checkbox',{name:en?'I want to save this itinerary and its notes on this device.':'我確認將此行程及筆記保存於這部裝置。',exact:true}).check();
 await page.getByRole('button',{name:en?'Save itinerary on this device':'保存行程至此裝置',exact:true}).click();
 const status=page.getByRole('status',{name:en?'Device draft status':'裝置草稿狀態',exact:true});await expect(status).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [original]=await stored(page),day=(n:number)=>page.getByRole('group',{name:en?`Saved day ${n}`:`已保存日程 ${n}`,exact:true});
 const stop=(d:number,n:number)=>day(d).getByRole('group',{name:en?`Stop ${n}`:`站點 ${n}`,exact:true});
 const time=(d:number,n:number)=>stop(d,n).getByRole('textbox',{name:en?'Start time (HH:mm, optional)':'開始時間（HH:mm，可選）',exact:true});
 const duration=(d:number,n:number)=>stop(d,n).getByRole('textbox',{name:en?'Duration in minutes (optional)':'停留分鐘（可選）',exact:true});
 const save=page.getByRole('button',{name:en?'Save device draft':'保存裝置草稿',exact:true});
 await time(1,1).fill('24:00');await save.click();await expect(time(1,1)).toHaveAttribute('aria-invalid','true');
 await expect(status).toContainText('23:59');expect(await stored(page)).toEqual([original]);
 await time(1,1).fill('00:00');await duration(1,1).fill('1.5');await save.click();
 await expect(duration(1,1)).toHaveAttribute('aria-invalid','true');await expect(status).toContainText('1440');expect(await stored(page)).toEqual([original]);
 await page.getByRole('link',{name:en?'View saved device trips':'查看已保存的裝置行程',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:en?'Unsaved device draft':'未保存的裝置草稿',exact:true});
 await dialog.getByRole('button',{name:en?'Save and leave':'保存後離開',exact:true}).click();
 await expect(dialog).toContainText(en?'Latest edits were not saved':'最新修改尚未保存');expect(await stored(page)).toEqual([original]);
 await dialog.getByRole('button',{name:en?'Continue editing':'繼續編輯',exact:true}).click();await expect(duration(1,1)).toHaveValue('1.5');
 await duration(1,1).fill('90');await duration(1,2).fill('1440');
 await stop(1,1).getByRole('combobox',{name:en?'Move to day':'移至日程',exact:true}).selectOption({label:en?'Day 2 · Second day':'第 2 天 · 第二天'});
 await stop(1,1).getByRole('button',{name:en?'Move stop to day':'移動站點至日程',exact:true}).click();
 await expect(time(2,2)).toHaveValue('00:00');await expect(duration(2,2)).toHaveValue('90');expect(await stored(page)).toEqual([original]);
 await save.click();await expect(status).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [saved]=await stored(page);expect(saved.id).toBe(original.id);expect(saved.ownerId).toBe(original.ownerId);
 expect(saved.days.map((value:any)=>value.offset)).toEqual([0,1]);
 expect(saved.days[1].stops[1]).toEqual({...original.days[0].stops[0],startMinuteOfDay:0,durationMinutes:90});
 expect(saved.days[0].stops[0]).toEqual({...original.days[0].stops[1],startMinuteOfDay:null,durationMinutes:1440});
 expect(JSON.stringify(saved)).not.toMatch(/editorKey|scheduleInput/);
 await page.reload();await page.goto('/'+locale+'/trips');await showSavedTrips(page,en).click();
 await continueEditing(page,title,en);
 await expect(time(2,2)).toHaveValue('00:00');await expect(duration(2,2)).toHaveValue('90');
 await expect(stop(2,2).getByRole('textbox',{name:en?'Draft private note':'草稿私人筆記',exact:true})).toHaveValue('PRIVATE_TIMING_NOTE');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await time(2,2).fill('');await duration(2,2).fill('');await save.click();
 await expect(page.getByRole('status',{name:en?'Local import status':'本機匯入狀態',exact:true})).toContainText(en?'Device draft saved':'裝置草稿已保存');
 await reviewForImport(page,title,en);
 await expect(page.getByRole('link',{name:en?'Sign in and return to preview':'登入後返回預覽',exact:true})).toBeVisible();
 const [cleared]=await stored(page);expect(cleared.id).toBe(original.id);expect(cleared.days[1].stops[1]).toEqual(original.days[0].stops[0]);
 expect(cleared.days[0].stops[0].durationMinutes).toBe(1440);expect(apiPosts).toEqual([]);
});

for(const locale of ['en','zh-HK'])test(`moving a saved stop between days preserves its note, focus and saved identity in ${locale}`,async({page})=>{
 const en=locale==='en';await page.setViewportSize({width:en?390:320,height:850});await openPlanner(page,locale);
 const title=en?'Cross-day weekend':'跨日週末',destinationTitle=en?'Afternoon '+ 'W'.repeat(170):'午後'+ '旅'.repeat(180);
 if(en)await fillPlanner(page);
 else{
  await page.getByRole('textbox',{name:'時區',exact:true}).fill('Asia/Hong_Kong');
  await page.getByRole('textbox',{name:'站點，每行一個',exact:true}).fill('海旁\n咖啡店');
 }
 await page.getByRole('textbox',{name:en?'Trip title':'行程標題',exact:true}).fill(title);
 await page.getByRole('textbox',{name:en?'Trip note (optional)':'行程筆記（可選）',exact:true}).fill('PRIVATE_CROSS_DAY_NOTE');
 await addDay(page,2,destinationTitle,en?'Museum':'博物館',locale);
 await page.getByRole('button',{name:en?'Review itinerary':'檢視行程',exact:true}).click();
 await page.getByRole('checkbox',{name:en?'I want to save this itinerary and its notes on this device.':'我確認將此行程及筆記保存於這部裝置。',exact:true}).check();
 await page.getByRole('button',{name:en?'Save itinerary on this device':'保存行程至此裝置',exact:true}).click();
 const status=page.getByRole('status',{name:en?'Device draft status':'裝置草稿狀態',exact:true});await expect(status).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [original]=await stored(page),day=(number:number)=>page.getByRole('group',{name:en?`Saved day ${number}`:`已保存日程 ${number}`,exact:true});
 const source=day(1).getByRole('group',{name:en?'Stop 1':'站點 1',exact:true});
 const destination=source.getByRole('combobox',{name:en?'Move to day':'移至日程',exact:true});
 await expect(source.getByRole('button',{name:en?'Move stop to day':'移動站點至日程',exact:true})).toBeDisabled();
 await destination.selectOption({label:en?`Day 2 · ${destinationTitle}`:`第 2 天 · ${destinationTitle}`});
 expect(await stored(page)).toEqual([original]);
 await expect(page.getByRole('link',{name:en?'Sign in to review import':'登入以核對匯入',exact:true})).toBeVisible();
 await source.getByRole('button',{name:en?'Move stop to day':'移動站點至日程',exact:true}).click();
 const moved=day(2).getByRole('group',{name:en?'Stop 2':'站點 2',exact:true});
 await expect(moved.getByRole('textbox',{name:en?'Draft stop title':'草稿站點名稱',exact:true})).toHaveValue(en?'Harbour':'海旁');
 await expect(moved.getByRole('textbox',{name:en?'Draft stop title':'草稿站點名稱',exact:true})).toBeFocused();
 await expect(moved.getByRole('textbox',{name:en?'Draft private note':'草稿私人筆記',exact:true})).toHaveValue('PRIVATE_CROSS_DAY_NOTE');
 await expect(moved.getByRole('combobox',{name:en?'Move to day':'移至日程',exact:true})).toHaveValue('');
 await expect(day(1).getByRole('textbox',{name:en?'Draft stop title':'草稿站點名稱',exact:true})).toHaveCount(1);
 expect(await stored(page)).toEqual([original]);
 await page.getByRole('button',{name:en?'Save device draft':'保存裝置草稿',exact:true}).click();await expect(status).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [saved]=await stored(page);expect(saved.id).toBe(original.id);expect(saved.ownerId).toBe(original.ownerId);expect(saved.days.map((value:any)=>value.offset)).toEqual([0,1]);
 expect(saved.days[0].stops.map((value:any)=>value.title)).toEqual([en?'Coffee':'咖啡店']);
 expect(saved.days[1].stops[1]).toEqual(original.days[0].stops[0]);expect(JSON.stringify(saved)).not.toContain('editorKey');
 await page.reload();await page.goto('/'+locale+'/trips');await showSavedTrips(page,en).click();
 await continueEditing(page,title,en);
 await expect(day(2).getByRole('textbox',{name:en?'Draft private note':'草稿私人筆記',exact:true}).last()).toHaveValue('PRIVATE_CROSS_DAY_NOTE');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

for(const locale of ['en','zh-HK'])test(`saved manual trip structure preserves surviving notes through reorder, removal and reload in ${locale}`,async({page})=>{
 const en=locale==='en';await page.setViewportSize({width:en?390:320,height:850});
 const apiPosts:string[]=[];page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname.startsWith('/api/'))apiPosts.push(request.url());});
 await openPlanner(page,locale);
 if(en)await fillPlanner(page);
 else{
  await page.getByRole('textbox',{name:'行程標題',exact:true}).fill('原行程');
  await page.getByRole('textbox',{name:'時區',exact:true}).fill('Asia/Hong_Kong');
  await page.getByRole('textbox',{name:'站點，每行一個',exact:true}).fill('海旁\n咖啡店');
 }
 await page.getByRole('textbox',{name:en?'Trip note (optional)':'行程筆記（可選）',exact:true}).fill('PRIVATE_KEEP');
 await page.getByRole('button',{name:en?'Review itinerary':'檢視行程',exact:true}).click();
 await page.getByRole('checkbox',{name:en?'I want to save this itinerary and its notes on this device.':'我確認將此行程及筆記保存於這部裝置。',exact:true}).check();
 await page.getByRole('button',{name:en?'Save itinerary on this device':'保存行程至此裝置',exact:true}).click();
 const status=page.getByRole('status',{name:en?'Device draft status':'裝置草稿狀態',exact:true});await expect(status).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [original]=await stored(page),day=(number:number)=>page.getByRole('group',{name:en?`Saved day ${number}`:`已保存日程 ${number}`,exact:true});
 const stop=(number:number,position:number)=>day(number).getByRole('group',{name:en?`Stop ${position}`:`站點 ${position}`,exact:true});
 await expect(day(1).getByRole('button',{name:en?'Remove day':'移除此日',exact:true})).toBeDisabled();
 await day(1).getByRole('button',{name:en?'Add stop':'加入站點',exact:true}).click();
 const museum=en?'Museum':'博物館';
 await stop(1,3).getByRole('textbox',{name:en?'Draft stop title':'草稿站點名稱',exact:true}).pressSequentially(museum);
 await expect(stop(1,3).getByRole('textbox',{name:en?'Draft stop title':'草稿站點名稱',exact:true})).toHaveValue(museum);
 await stop(1,3).getByRole('textbox',{name:en?'Draft private note':'草稿私人筆記',exact:true}).fill('MUSEUM_PRIVATE');
 await stop(1,3).getByRole('button',{name:en?'Move stop earlier':'提前站點',exact:true}).click();
 await stop(1,2).getByRole('button',{name:en?'Move stop later':'延後站點',exact:true}).click();
 await stop(1,3).getByRole('button',{name:en?'Move stop earlier':'提前站點',exact:true}).click();
 await stop(1,3).getByRole('button',{name:en?'Remove stop':'移除站點',exact:true}).click();
 const stopDialog=page.getByRole('dialog',{name:en?'Remove this stop?':'移除此站點？',exact:true});
 await expect(stopDialog).toContainText(en?'private note':'私人筆記');
 await stopDialog.getByRole('button',{name:en?'Keep stop':'保留站點',exact:true}).click();
 await expect(day(1).getByRole('textbox',{name:en?'Draft stop title':'草稿站點名稱',exact:true})).toHaveCount(3);
 await stop(1,3).getByRole('button',{name:en?'Remove stop':'移除站點',exact:true}).click();
 await stopDialog.getByRole('button',{name:en?'Remove stop':'移除站點',exact:true}).click();
 await page.getByRole('button',{name:en?'Add day':'加入一天',exact:true}).click();
 await day(2).getByRole('textbox',{name:en?'Draft day title':'草稿當日標題',exact:true}).fill(en?'Market day':'市集的一天');
 await day(2).getByRole('button',{name:en?'Add stop':'加入站點',exact:true}).click();
 await stop(2,1).getByRole('textbox',{name:en?'Draft stop title':'草稿站點名稱',exact:true}).fill(en?'Night market':'夜市');
 await stop(2,1).getByRole('textbox',{name:en?'Draft private note':'草稿私人筆記',exact:true}).fill('MARKET_PRIVATE');
 await day(2).getByRole('button',{name:en?'Move day earlier':'提前一天',exact:true}).click();
 await day(1).getByRole('button',{name:en?'Move day later':'延後一天',exact:true}).click();
 await day(2).getByRole('button',{name:en?'Move day earlier':'提前一天',exact:true}).click();
 await page.getByRole('button',{name:en?'Add day':'加入一天',exact:true}).click();
 await day(3).getByRole('textbox',{name:en?'Draft day title':'草稿當日標題',exact:true}).fill('Scratch');
 await day(3).getByRole('button',{name:en?'Remove day':'移除此日',exact:true}).click();
 const dayDialog=page.getByRole('dialog',{name:en?'Remove this day?':'移除此日？',exact:true});
 await dayDialog.getByRole('button',{name:en?'Keep day':'保留此日',exact:true}).click();
 await expect(day(3)).toBeVisible();
 await day(3).getByRole('button',{name:en?'Remove day':'移除此日',exact:true}).click();
 await dayDialog.getByRole('button',{name:en?'Remove day':'移除此日',exact:true}).click();
 expect(await stored(page)).toEqual([original]);
 await page.getByRole('button',{name:en?'Save device draft':'保存裝置草稿',exact:true}).click();await expect(status).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [saved]=await stored(page);expect(saved.id).toBe(original.id);expect(saved.ownerId).toBe(original.ownerId);expect(saved.days.map((value:any)=>value.offset)).toEqual([0,1]);
 expect(saved.days.map((value:any)=>value.stops.map((value:any)=>[value.title,value.travellerNote]))).toEqual([[[en?'Night market':'夜市','MARKET_PRIVATE']],[[en?'Harbour':'海旁','PRIVATE_KEEP'],[museum,'MUSEUM_PRIVATE']]]);
 expect(JSON.stringify(saved)).not.toContain('editorKey');
 await page.reload();await page.goto('/'+locale+'/trips');await showSavedTrips(page,en).click();
 await continueEditing(page,original.title,en);
 await expect(stop(2,1).getByRole('textbox',{name:en?'Draft private note':'草稿私人筆記',exact:true})).toHaveValue('PRIVATE_KEEP');
 await expect(stop(2,2).getByRole('textbox',{name:en?'Draft private note':'草稿私人筆記',exact:true})).toHaveValue('MUSEUM_PRIVATE');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);expect(apiPosts).toEqual([]);
});

for(const decision of ['Save and leave','Discard unsaved edits'])test(`saved structure navigation: ${decision}`,async({page})=>{
 await openPlanner(page);await fillPlanner(page);await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const [original]=await stored(page),day=page.getByRole('group',{name:'Saved day 1',exact:true});
 await day.getByRole('button',{name:'Add stop',exact:true}).click();await day.getByRole('textbox',{name:'Draft stop title',exact:true}).last().fill('Later stop');
 await page.getByRole('link',{name:'View saved device trips',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Unsaved device draft',exact:true});await dialog.getByRole('button',{name:'Continue editing',exact:true}).click();
 expect(await stored(page)).toEqual([original]);await expect(day.getByRole('textbox',{name:'Draft stop title',exact:true}).last()).toHaveValue('Later stop');
 await page.getByRole('link',{name:'View saved device trips',exact:true}).click();await dialog.getByRole('button',{name:decision,exact:true}).click();await expect(page).toHaveURL(/\/en\/trips$/);
 const [saved]=await stored(page);expect(saved.id).toBe(original.id);expect(saved.days[0].stops.map((stop:any)=>stop.title)).toEqual(decision==='Save and leave'?['Harbour','Coffee','Later stop']:['Harbour','Coffee']);
 expect(JSON.stringify(saved)).not.toContain('editorKey');
});

test('keyboard focus follows moved saved stops and days',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('textbox',{name:'Stops, one per line',exact:true}).fill('Harbour\nCoffee\nMuseum\nMarket');
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const day=(number:number)=>page.getByRole('group',{name:`Saved day ${number}`,exact:true});
 const stop=(position:number)=>day(1).getByRole('group',{name:`Stop ${position}`,exact:true});
 const move=async(button:ReturnType<Page['getByRole']>)=>{
  const node=await button.elementHandle();expect(node).not.toBeNull();await button.click();
  expect(await node!.evaluate(element=>element.isConnected&&element===document.activeElement)).toBe(true);
 };
 await stop(2).getByRole('textbox',{name:'Draft private note',exact:true}).fill('FOCUS_NOTE');
 await move(stop(2).getByRole('button',{name:'Move stop later',exact:true}));
 await expect(stop(3).getByRole('textbox',{name:'Draft stop title',exact:true})).toHaveValue('Coffee');
 await expect(stop(3).getByRole('textbox',{name:'Draft private note',exact:true})).toHaveValue('FOCUS_NOTE');
 await move(stop(3).getByRole('button',{name:'Move stop earlier',exact:true}));
 await page.getByRole('button',{name:'Add day',exact:true}).click();await page.getByRole('button',{name:'Add day',exact:true}).click();
 await move(day(1).getByRole('button',{name:'Move day later',exact:true}));
 await move(day(3).getByRole('button',{name:'Move day earlier',exact:true}));
});

for(const locale of ['en','zh-HK'])test(`saved manual trip details survive editing and reopening in ${locale}`,async({page})=>{
 const en=locale==='en';await page.setViewportSize({width:en?390:320,height:850});await openPlanner(page,locale);
 if(en)await fillPlanner(page);
 else{
  await page.getByRole('textbox',{name:'行程標題',exact:true}).fill('原本的行程');
  await page.getByRole('textbox',{name:'時區',exact:true}).fill('Asia/Hong_Kong');
  await page.getByRole('textbox',{name:'站點，每行一個',exact:true}).fill('海旁\n咖啡店');
 }
 await addDay(page,2,en?'Second day':'第二天',en?'Market':'市集',locale);
 await page.getByRole('button',{name:en?'Review itinerary':'檢視行程',exact:true}).click();
 await page.getByRole('checkbox',{name:en?'I want to save this itinerary and its notes on this device.':'我確認將此行程及筆記保存於這部裝置。',exact:true}).check();
 await page.getByRole('button',{name:en?'Save itinerary on this device':'保存行程至此裝置',exact:true}).click();
 await expect(page.getByRole('status',{name:en?'Device draft status':'裝置草稿狀態',exact:true})).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [original]=await stored(page);
 const renamed=en?'Updated weekend':'更新後的週末';
 await page.getByRole('textbox',{name:en?'Draft trip title':'草稿行程標題',exact:true}).fill(renamed);
 await page.getByLabel(en?'Draft start date (optional)':'草稿開始日期（可選）',{exact:true}).filter({visible:true}).fill('2026-12-01');
 await page.getByRole('textbox',{name:en?'Draft time zone':'草稿時區',exact:true}).fill('Asia/Tokyo');
 await page.getByRole('textbox',{name:en?'Draft day title':'草稿當日標題',exact:true}).last().fill(en?'A quiet afternoon':'悠閒的下午');
 expect(await stored(page)).toEqual([original]);
 await expect(page.getByRole('button',{name:en?'Sign in to review import':'登入以核對匯入',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:en?'Save device draft':'保存裝置草稿',exact:true}).click();
 await expect(page.getByRole('status',{name:en?'Device draft status':'裝置草稿狀態',exact:true})).toContainText(en?'Device draft saved':'裝置草稿已保存');
 const [saved]=await stored(page);expect(saved).toMatchObject({id:original.id,ownerId:original.ownerId,title:renamed,startDate:'2026-12-01',timezone:'Asia/Tokyo'});
 expect(saved.days.map((day:any)=>day.stops)).toEqual(original.days.map((day:any)=>day.stops));
 await page.reload();await page.goto('/'+locale+'/trips');
 await showSavedTrips(page,en).click();
 await continueEditing(page,renamed,en);
 await expect(page.getByRole('textbox',{name:en?'Draft trip title':'草稿行程標題',exact:true})).toHaveValue(renamed);
 await expect(page.getByLabel(en?'Draft start date (optional)':'草稿開始日期（可選）',{exact:true}).filter({visible:true})).toHaveValue('2026-12-01');
 await expect(page.getByRole('textbox',{name:en?'Draft time zone':'草稿時區',exact:true})).toHaveValue('Asia/Tokyo');
 await expect(page.getByRole('textbox',{name:en?'Draft day title':'草稿當日標題',exact:true}).last()).toHaveValue(en?'A quiet afternoon':'悠閒的下午');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('invalid saved metadata keeps the confirmed copy and becomes editable for a corrected retry',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const [original]=await stored(page);
 await page.getByRole('textbox',{name:'Draft time zone',exact:true}).fill('Invalid/Nowhere');
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('valid time zone');
 expect(await stored(page)).toEqual([original]);
 await expect(page.getByRole('textbox',{name:'Draft time zone',exact:true})).toHaveValue('Invalid/Nowhere');
 await page.getByRole('textbox',{name:'Draft time zone',exact:true}).fill('Asia/Tokyo');
 await page.getByLabel('Draft start date (optional)',{exact:true}).filter({visible:true}).fill('');
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const [saved]=await stored(page);expect(saved.id).toBe(original.id);expect(saved.startDate).toBeNull();expect(saved.timezone).toBe('Asia/Tokyo');expect(saved.days).toEqual(original.days);
});

test('an unconfirmed metadata readback preserves the editor and retries the same device copy',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const [original]=await stored(page);
 await page.getByRole('textbox',{name:'Draft trip title',exact:true}).fill('Unconfirmed title');
 await page.evaluate(()=>{
  const get=IDBObjectStore.prototype.getAll;let fail=true;
  IDBObjectStore.prototype.getAll=function(...args){if(this.name==='trips'&&fail){fail=false;throw new DOMException('Read unavailable','UnknownError');}return get.apply(this,args);};
 });
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('not confirmed');
 await expect(page.getByRole('textbox',{name:'Draft trip title',exact:true})).toHaveValue('Unconfirmed title');
 await expect(page.getByRole('button',{name:'Sign in to review import',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const copies=await stored(page);expect(copies).toHaveLength(1);expect(copies[0]).toMatchObject({id:original.id,ownerId:original.ownerId,title:'Unconfirmed title'});expect(copies[0].days).toEqual(original.days);
});

test('a traveller can arrange multiple days, confirm removal and reopen the complete saved trip',async({page})=>{
 await openPlanner(page);
 await expect(page.getByRole('button',{name:'Add day',exact:true})).toBeVisible();
 await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 const second=await addDay(page,2,'Market day','Night market\nTea');
 await expect(page.getByRole('region',{name:'Itinerary preview',exact:true})).toHaveCount(0);
 await addDay(page,3,'Spare day','Optional stop');
 const third=page.getByRole('group',{name:'Day 3',exact:true});
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await third.getByRole('button',{name:'Remove day',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Remove this day?',exact:true});
 await expect(dialog).toContainText('Spare day');
 await dialog.getByRole('button',{name:'Keep day',exact:true}).click();
 await expect(third.getByRole('textbox',{name:'Stops, one per line',exact:true})).toHaveValue('Optional stop');
 await expect(page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true})).toBeChecked();
 await third.getByRole('button',{name:'Remove day',exact:true}).click();
 await dialog.getByRole('button',{name:'Remove day',exact:true}).click();
 await expect(page.getByRole('group',{name:'Day 3',exact:true})).toHaveCount(0);
 await expect(page.getByRole('region',{name:'Itinerary preview',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await second.getByRole('button',{name:'Move day earlier',exact:true}).click();
 await expect(page.getByRole('region',{name:'Itinerary preview',exact:true})).toHaveCount(0);
 await expect(page.getByRole('group',{name:'Day 1',exact:true}).getByRole('textbox',{name:'Day title',exact:true})).toHaveValue('Market day');
 await page.getByRole('group',{name:'Day 1',exact:true}).getByRole('button',{name:'Move day later',exact:true}).click();
 await expect(page.getByRole('group',{name:'Day 2',exact:true}).getByRole('textbox',{name:'Day title',exact:true})).toHaveValue('Market day');
 await page.getByRole('group',{name:'Day 2',exact:true}).getByRole('button',{name:'Move day earlier',exact:true}).click();
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 const preview=page.getByRole('region',{name:'Itinerary preview',exact:true});
 await expect(preview).toContainText('Night market');await expect(preview).toContainText('Harbour');
 await expect(page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true})).not.toBeChecked();
 expect(await stored(page)).toEqual([]);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const [copy]=await stored(page);expect(copy.days.map((day:any)=>[day.offset,day.title,day.stops.map((stop:any)=>stop.title)])).toEqual([[0,'Market day',['Night market','Tea']],[1,'Day 1',['Harbour','Coffee']]]);
 expect(copy.days.flatMap((day:any)=>day.stops).map((stop:any)=>stop.travellerNote)).toEqual(['PRIVATE_TRIP_NOTE','','','']);
 await page.reload();await page.goto('/en/trips');
 await showSavedTrips(page).click();
 await continueEditing(page,'Harbour weekend');
 await expect(page.getByRole('textbox',{name:'Draft stop title',exact:true})).toHaveCount(4);
 await page.getByRole('textbox',{name:'Draft stop title',exact:true}).last().fill('Revised coffee');
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByRole('status',{name:'Local import status',exact:true})).toContainText('Device draft saved');
 const [updated]=await stored(page);expect(updated.id).toBe(copy.id);expect(updated.days[1].stops[1].title).toBe('Revised coffee');
 expect(updated.days[0].stops[0].travellerNote).toBe('PRIVATE_TRIP_NOTE');
});

test('an empty later day blocks review without discarding earlier days or saving',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('button',{name:'Add day',exact:true}).click();
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await expect(page.locator('.cs-trip-handoff [role="alert"]')).toContainText('stops');
 await expect(page.getByRole('group',{name:'Day 1',exact:true}).getByRole('textbox',{name:'Stops, one per line',exact:true})).toHaveValue('Harbour\nCoffee');
 await expect(page.getByRole('region',{name:'Itinerary preview',exact:true})).toHaveCount(0);
 expect(await stored(page)).toEqual([]);
});

test('removing the first day retains the trip note once on the new first stop',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await addDay(page,2,'Remaining day','Market\nTea');
 await page.getByRole('group',{name:'Day 1',exact:true}).getByRole('button',{name:'Remove day',exact:true}).click();
 await page.getByRole('dialog',{name:'Remove this day?',exact:true}).getByRole('button',{name:'Remove day',exact:true}).click();
 await expect(page.getByRole('group',{name:'Day 1',exact:true}).getByRole('button',{name:'Remove day',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const [copy]=await stored(page);expect(copy.days).toHaveLength(1);expect(copy.days[0].title).toBe('Remaining day');
 expect(copy.days[0].stops.map((stop:any)=>[stop.title,stop.travellerNote])).toEqual([['Market','PRIVATE_TRIP_NOTE'],['Tea','']]);
});

test('long day titles wrap in mobile itinerary previews',async({page})=>{
 await page.setViewportSize({width:320,height:850});await openPlanner(page);await fillPlanner(page);
 const title='W'.repeat(200);
 await page.getByRole('textbox',{name:'Day title',exact:true}).fill(title);
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 const heading=page.getByRole('region',{name:'Itinerary preview',exact:true}).getByRole('heading',{name:title,exact:true});
 await expect(heading).toBeVisible();
 expect(await heading.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 await page.goto('/en/trips');
 await showSavedTrips(page).click();
 await continueEditing(page,'Harbour weekend');
 const restoredHeading=page.getByRole('heading',{name:title,exact:true});
 expect(await restoredHeading.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('Traditional Chinese travellers can prepare and save more than one day',async({page})=>{
 await openPlanner(page,'zh-HK');
 await page.getByRole('textbox',{name:'行程標題',exact:true}).fill('兩天散步');
 await page.getByRole('textbox',{name:'時區',exact:true}).fill('Asia/Hong_Kong');
 await page.getByRole('textbox',{name:'站點，每行一個',exact:true}).fill('海旁');
 await addDay(page,2,'市集的一天','市集\n咖啡店','zh-HK');
 await page.getByRole('button',{name:'檢視行程',exact:true}).click();
 await expect(page.getByRole('region',{name:'行程預覽',exact:true})).toContainText('市集的一天');
 await page.getByRole('checkbox',{name:'我確認將此行程及筆記保存於這部裝置。',exact:true}).check();
 await page.getByRole('button',{name:'保存行程至此裝置',exact:true}).click();
 await expect(page.getByRole('status',{name:'裝置草稿狀態',exact:true})).toContainText('裝置草稿已保存');
 const [copy]=await stored(page);expect(copy.days.map((day:any)=>day.offset)).toEqual([0,1]);expect(copy.days[1].stops.map((stop:any)=>stop.title)).toEqual(['市集','咖啡店']);
});

test('homepage to reviewed device trip survives reload, editing and deletion in the existing workflow',async({page})=>{
 const posts:string[]=[];page.on('request',r=>{if(r.method()==='POST')posts.push(r.url());});
 await openPlanner(page);await fillPlanner(page);
 await expect(page.getByRole('button',{name:'Save itinerary on this device',exact:true})).toBeDisabled();
 expect(await stored(page)).toEqual([]);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const rows=await stored(page);expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({origin:'manual',title:'Harbour weekend',startDate:'2026-11-07',timezone:'Asia/Hong_Kong'});
 expect(rows[0].source).toBeUndefined();expect(rows[0].days[0].stops.map((s:any)=>s.title)).toEqual(['Harbour','Coffee']);
 expect(rows[0].days[0].stops[0]).toMatchObject({travellerNote:'PRIVATE_TRIP_NOTE',startMinuteOfDay:null,durationMinutes:null});
 expect(posts).toEqual([]);expect(page.url()).not.toContain('PRIVATE');
 await page.reload();await page.getByRole('link',{name:'Open existing workflow',exact:true}).click();
 await showSavedTrips(page).click();
 await continueEditing(page,'Harbour weekend');
 await expect(page.getByRole('textbox',{name:'Draft private note',exact:true}).first()).toHaveValue('PRIVATE_TRIP_NOTE');
 await page.getByRole('textbox',{name:'Draft stop title',exact:true}).first().fill('Revised harbour');
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByText('Device draft saved. Review it before confirming account import.',{exact:true})).toBeVisible();
 expect((await stored(page))[0].days[0].stops[0].title).toBe('Revised harbour');
 await continueEditing(page,'Harbour weekend');
 await page.getByRole('button',{name:'Delete this device draft',exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Delete device copy',exact:true}).click();
 await expect(page.getByText('This device copy was deleted. Account trips and other copies are kept.',{exact:true})).toBeVisible();
 expect(await stored(page)).toEqual([]);
});

test('editing a reviewed itinerary invalidates consent and nothing saves on account change',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('textbox',{name:'Trip title',exact:true}).fill('Revised weekend');
 await expect(page.getByRole('region',{name:'Itinerary preview',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await expect(page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true})).not.toBeChecked();
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kinnso:account-invalidated',{detail:{ownerId:'different-account'}})));
 await expect(page.getByRole('textbox',{name:'Trip note (optional)',exact:true})).toHaveCount(0);
 expect(await stored(page)).toEqual([]);
});

test('an unconfirmed save can be retried with the same device identity after a lost readback',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.evaluate(()=>{
  const put=IDBObjectStore.prototype.put,getAll=IDBObjectStore.prototype.getAll;
  (window as any).draftIds=[];(window as any).failDraftRead=true;
  IDBObjectStore.prototype.put=function(value,...args){if(this.name==='trips')(window as any).draftIds.push(value.id);return put.call(this,value,...args);};
  IDBObjectStore.prototype.getAll=function(...args){if(this.name==='trips'&&(window as any).failDraftRead){(window as any).failDraftRead=false;throw new DOMException('Readback unavailable','UnknownError');}return getAll.apply(this,args);};
 });
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.locator('.cs-trip-handoff [role="alert"]')).toContainText('Could not confirm');
 await expect(page.getByRole('textbox',{name:'Trip note (optional)',exact:true})).toHaveValue('PRIVATE_TRIP_NOTE');
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const ids=await page.evaluate(()=>(window as any).draftIds);expect(ids).toHaveLength(2);expect(ids[1]).toBe(ids[0]);expect(await stored(page)).toHaveLength(1);
});

test('invalid input stays editable without a device write',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('textbox',{name:'Time zone',exact:true}).fill('Invalid/Nowhere');
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 await expect(page.locator('.cs-trip-handoff [role="alert"]')).toContainText('valid time zone');
 await expect(page.getByRole('textbox',{name:'Trip title',exact:true})).toHaveValue('Harbour weekend');
 expect(await stored(page)).toEqual([]);
});

const naraTimeZone='Asia/Tokyo';
const naraTest=test.extend({timezoneId:naraTimeZone});
const singaporeNaraTest=test.extend({timezoneId:'Asia/Singapore'});
const naraGuideContext={cityId:'Q169134',destinationId:'22222222-2222-4222-8222-222222222222'};
const naraIds=['7e24b7e1-9c92-5fb2-a6f5-1b4f13073d19','bfcdc1aa-cc47-57db-84e4-c09672300509'];
const naraLookup={...naraGuideContext,placeIds:naraIds};
const naraGuide={
 match:{kind:'saved_places',matchedPlaceIds:naraIds},
 id:'33333333-3333-4333-8333-333333333333',title:'Nara temple walk',city:'Nara',
 summary:'A day visiting the temples of Nara.',coverUrl:null,creatorHandle:'nara-creator',savesCount:0,
};
const matchedGuidesPath='**/api/public-guides/matched**';

async function openNaraStarter(page:Page,locale:string){
 const response=await page.goto(`/${locale}/workroom/plan?starter=nara-kofukuji-yakushiji-rail&lang=ja`);
 expect(await response?.text()).toContain('旅程を計画');
 await page.waitForLoadState('load');
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 await expect(page.getByRole('textbox',{name:'タイムゾーン',exact:true})).toHaveValue(naraTimeZone);
 await expect(page.getByText(/^(Loading workspace…|正在載入工作區…)$/)).toHaveCount(0);
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
}


const adjustments='ルートの日名と立ち寄り先を調整（任意）';
for(const [width,height] of [[390,844],[360,800],[195,422]])naraTest(`reviewed Nara route fits and saves edits at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height});
 await page.route('**/api/starter-trip',route=>route.fulfill({json:{ok:true}}));
 await openNaraStarter(page,'en');
 const fits=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
 const region=page.getByRole('region',{name:'確認済みのルート'});
 const title='興福寺 → 近鉄奈良駅 → 大和西大寺駅 → 西ノ京駅 → 薬師寺';
 const article='興福寺と薬師寺をめぐる奈良の寺院散策';
 const url='https://www.kinnso.ai/ja/articles/destinations/nara-things-to-do';
 await expect(region.getByRole('heading',{name:title,exact:true})).toBeVisible();
 await expect(region.getByText(title,{exact:true})).toHaveCount(1);
 await expect(region.getByText('奈良市',{exact:true})).toBeVisible();
 await expect(region.locator('ol li')).toHaveText(['興福寺','薬師寺']);
 await expect(region.getByRole('list',{name:'移動案内'}).getByRole('listitem')).toHaveText(['近鉄奈良駅','大和西大寺駅','西ノ京駅']);
 const source=region.getByRole('link',{name:article+' 新しいタブで開く',exact:true});
 await expect(source).toBeVisible();
 await expect(source).toHaveText(article);
 await expect(source).toHaveAttribute('href',url);
 await expect(source).toHaveAttribute('target','_blank');
 for(const token of ['noopener','noreferrer'])await expect(source).toHaveAttribute('rel',new RegExp(token));
 expect(await page.locator('body').innerText()).not.toContain(url);
 expect(await source.evaluate(a=>Array.from(a.getClientRects()).every(r=>r.left>=0&&r.right<=innerWidth))).toBe(true);
 if(width===195)expect(await source.evaluate(a=>{
  const text=document.createRange();
  text.selectNodeContents(a);
  return text.getClientRects().length;
 })).toBeGreaterThan(1);
 await fits();
 const top=page.getByRole('link',{name:'保存した端末の旅程',exact:true});
 await expect(top).toHaveAttribute('href','/en/trips');
 const stopsLinks=region.locator('ol').getByRole('link');
 await expect(stopsLinks).toHaveCount(2);
 for(const link of [top,source,...await stopsLinks.all()]){
  const bounds=(await link.boundingBox())!;
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.width).toBeGreaterThanOrEqual(44);
 }
 expect(await top.evaluate(a=>a.compareDocumentPosition(document.querySelector('.cs-trip-handoff form')!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
 const details=page.locator('details').filter({hasText:adjustments});
 await expect(details).toHaveJSProperty('open',false);
 const day=details.getByLabel('その日のタイトル');
 const stops=details.getByLabel('立ち寄り先（1行に1か所）');
 await expect(day).toHaveValue('1日目');
 await expect(stops).toHaveValue('興福寺\n薬師寺');
 const summary=details.locator('summary');
 await summary.click();
 await day.fill('寺院巡り');
 await stops.fill('薬師寺\n興福寺');
 await fits();
 await summary.click();
 await summary.click();
 await expect(day).toHaveValue('寺院巡り');
 await summary.click();
 expect(await stored(page)).toEqual([]);
 const panel=page.locator('.cs-save-panel');
 const actions=panel.locator('.cs-actions');
 const consent=panel.getByRole('checkbox');
 const save=actions.getByRole('button',{name:'この端末に旅程を保存'});
 const back=actions.getByRole('link',{name:'保存した端末の旅程を見る'});
 await expect(back).toHaveAttribute('href','/en/trips');
 await expect(save).toBeDisabled();
 await expect(panel).toHaveCSS('position','static');
 const nav=page.locator('.k-bottom-nav');
 if(width!==195){
  await expect(nav).toBeVisible();
  await consent.focus();
  await expect(consent).toBeFocused();
  await page.keyboard.press('Space');
  await expect(consent).toBeChecked();
  await expect(save).toBeEnabled();
 }
 for(const control of [consent,save,back]){
  if(width===195){
   await control.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  }else if(control!==consent){
   await page.keyboard.press('Tab');
   await expect(control).toBeFocused();
   await expect(panel).toBeInViewport({ratio:1});
   const bounds=(await panel.boundingBox())!;
   expect(bounds.y+bounds.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
  }
  await expect(control).toBeInViewport({ratio:1});
  expect(await control.evaluate(el=>{
   const r=el.getBoundingClientRect();
   return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))&&el.scrollWidth<=el.clientWidth;
  })).toBe(true);
  if(width===195&&control===consent)await consent.check();
 }
 await fits();
 await save.click();
 const heading=page.getByRole('heading',{name:'この端末だけの下書き'});
 await expect(heading).toBeFocused();
 await expect(heading).toBeInViewport();
 await expect(heading.locator('+ [role=status]')).toContainText('端末の下書きを保存しました');
 await expect(top).toBeVisible();
 await fits();
 const copies=await stored(page);
 expect(copies).toHaveLength(1);
 expect(copies[0].days[0]).toMatchObject({title:'寺院巡り',stops:[{title:'薬師寺',travellerNote:'出典: '+article+'\n'+url},{title:'興福寺'}]});
 await page.getByRole('textbox',{name:'下書きの旅程名',exact:true}).fill('奈良の週末');
 await page.getByRole('button',{name:'端末の下書きを保存',exact:true}).click();
 await expect(page.getByTestId('guest-save-state')).toContainText('端末の下書きを保存しました');
 expect(await stored(page)).toMatchObject([{id:copies[0].id,ownerId:copies[0].ownerId,title:'奈良の週末'}]);
});

singaporeNaraTest('a Nara starter keeps Asia/Tokyo on a Singapore device and keeps a typed zone',async({page})=>{
 await openNaraStarter(page,'en');
 await expect(page.getByRole('region',{name:'確認済みのルート',exact:true})).toBeVisible();
 const zone=page.getByRole('textbox',{name:'タイムゾーン',exact:true});
 await expect(zone).toHaveValue('Asia/Tokyo');
 await zone.fill('Asia/Singapore');
 await expect(page.getByRole('heading',{name:'旅程を計画',exact:true})).toBeVisible();
 await expect(zone).toHaveValue('Asia/Singapore');
});

singaporeNaraTest('an unavailable Japanese starter retains Japanese fallback controls from the first response',async({page})=>{
 const response=await page.goto('/en/workroom/plan?starter=missing-reviewed-starter&lang=ja');
 expect(await response?.text()).toContain('旅程を計画');
 await expect(page.getByRole('heading',{name:'旅程を計画',exact:true})).toBeVisible();
 await expect(page.getByText('現在このルートは利用できません。空の旅程から始められます。',{exact:true})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'タイムゾーン',exact:true})).toHaveValue('Asia/Singapore');
 await expect(page.locator('.cs-trip-handoff')).toHaveAttribute('lang','ja');
 await page.waitForLoadState('load');
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 await expect(page.locator('details').filter({hasText:adjustments})).toHaveCount(0);
 await expect(page.getByLabel('その日のタイトル')).toBeVisible();
 await expect(page.getByRole('button',{name:'日を追加'})).toBeVisible();
 await expect(page.getByRole('button',{name:'旅程を確認'})).toBeVisible();
 await expect(page.locator('.cs-save-panel')).toHaveCount(0);
 await page.getByRole('textbox',{name:'旅程名',exact:true}).fill('Fallback itinerary');
 await page.getByRole('textbox',{name:'立ち寄り先（1行に1か所）',exact:true}).fill('Temple');
 await page.getByRole('button',{name:'旅程を確認',exact:true}).click();
 await page.getByRole('checkbox',{name:'この旅程とメモをこの端末に保存します。',exact:true}).check();
 await page.getByRole('button',{name:'この端末に旅程を保存',exact:true}).click();
 await expect(page.getByRole('heading',{name:'この端末だけの下書き',exact:true})).toBeVisible();
 expect(await stored(page)).toMatchObject([{title:'Fallback itinerary',timezone:'Asia/Singapore',presentationLocale:'ja'}]);
});

function confirmedNaraMatchedResponse(matched:{status:number;json:unknown},placeIds:readonly string[]){
 if(matched.status!==200)return matched;
 const body=matched.json;
 if(!body||typeof body!=='object'||Array.isArray(body))return matched;
 const payload=body as {ok?:unknown;data?:unknown};
 if(payload.ok!==true||!payload.data||typeof payload.data!=='object'||Array.isArray(payload.data))return matched;
 const data=payload.data as {items?:unknown};
 if(!Array.isArray(data.items))return matched;
 const requested=new Set(placeIds);
 const items=data.items.map((item):unknown=>{
  if(!item||typeof item!=='object'||Array.isArray(item))return item;
  const record=item as Record<string,unknown>,match=record.match;
  if(!match||typeof match!=='object'||Array.isArray(match))return item;
  const matchRecord=match as Record<string,unknown>;
  if(matchRecord.kind!=='saved_places'||!Array.isArray(matchRecord.matchedPlaceIds))return item;
  const matchedPlaceIds=[...new Set(matchRecord.matchedPlaceIds.filter(
   (id):id is string=>typeof id==='string'&&requested.has(id),
  ))];
  if(!matchedPlaceIds.length)throw new Error('Nara saved-place fixture must overlap the confirmed request');
  return {...record,match:{...matchRecord,matchedPlaceIds}};
 });
 return {...matched,json:{...(body as Record<string,unknown>),data:{...(data as Record<string,unknown>),items}}};
}

async function saveNaraStarter(page:Page,locale:string,matched:{status:number;json:unknown},startDate?:string){
 const heading=page.getByRole('heading',{name:'この端末の旅程に合うガイド',exact:true});
 const journeyPosts:string[]=[];
 const lookups:(typeof naraLookup)[]=[];
 const flow={
  id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',context:{planSource:'city',...naraGuideContext,locale},
  source:'unknown',plannerOpened:true,createdAt:new Date().toISOString(),expiresAt:Date.now()+600_000,
 };
 let trackingBaseline:Record<string,string|null>;
 await page.addInitScript(({decision,version,active,flow})=>{
  if(localStorage.getItem(version))return;
  localStorage.setItem(decision,'accepted');
  localStorage.setItem(version,'v2:'+flow.expiresAt);
  localStorage.setItem(active,JSON.stringify(flow));
 },{decision:analyticsConsentDecisionKey,version:analyticsConsentVersionKey,active:journeyTrackingKeys[0],flow});
 await page.route(url=>url.pathname==='/api/journey-flow',async route=>{
  if(route.request().method()==='POST')journeyPosts.push(route.request().url());
  await route.fulfill({json:{ok:true}});
 });
 await page.route('**/api/starter-trip',async route=>{
  expect(route.request().method()).toBe('POST');
  expect(route.request().postDataJSON()).toEqual({
   starter:'nara-kofukuji-yakushiji-rail',lang:'ja',digest:expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  await route.fulfill({json:{ok:true,guideContext:naraGuideContext}});
 });
 await page.route(matchedGuidesPath,async route=>{
  const {searchParams}=new URL(route.request().url());
  expect(searchParams.size).toBe(0);
  expect(route.request().method()).toBe('POST');
  if(!lookups.length){
   const [draft]=await stored(page);
   const bindings=JSON.stringify({
    expiresAt:flow.expiresAt,trips:{[draft.id]:flow},openedGuides:{},guideSelections:{},guideRequests:{},
   });
   trackingBaseline=await page.evaluate(({keys,bindings})=>{
    localStorage.setItem(keys[1],bindings);
    return Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]));
   },{keys:journeyTrackingKeys,bindings});
  }
  const request=route.request().postDataJSON() as typeof naraLookup;
  lookups.push(request);
  await route.fulfill(confirmedNaraMatchedResponse(matched,request.placeIds));
 });
 await openNaraStarter(page,locale);
 await expect(page.getByRole('region',{name:'確認済みのルート',exact:true})).toBeVisible();
 await expect(heading).toHaveCount(0);
 expect(await stored(page)).toEqual([]);
 if(startDate)await page.getByLabel('開始日（任意）',{exact:true}).fill(startDate);
 expect(await bookingDateHint(page)).toBeNull();
 await page.getByRole('checkbox',{name:'この旅程とメモをこの端末に保存します。',exact:true}).check();
 expect(lookups).toEqual([]);
 const [response]=await Promise.all([
  page.waitForResponse(matchedGuidesPath,{timeout:5000}),
  page.getByRole('button',{name:'この端末に旅程を保存',exact:true}).click(),
 ]);
 expect(response.status()).toBe(matched.status);
 expect(lookups).toContainEqual(naraLookup);
 await expect(page.getByRole('status',{name:'端末の下書きの状態',exact:true})).toContainText('端末の下書きを保存しました');
 async function expectNoJourneyWrites(unlinkedBookingRequestId?:string){
  const expected={...trackingBaseline};
  if(unlinkedBookingRequestId!==undefined){
   // Explicit submission retains the existing unlinked attribution decision.
   const bindingKey=journeyTrackingKeys[1];
   const bindings=JSON.parse(expected[bindingKey]!);
   bindings.guideRequests[naraGuide.id+':'+unlinkedBookingRequestId]={state:'submitted',selection:null};
   expected[bindingKey]=JSON.stringify(bindings);
  }
  expect(await page.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),journeyTrackingKeys)).toEqual(expected);
  expect(journeyPosts).toEqual([]);
 }
 return {heading,lookups,expectNoJourneyWrites};
}

async function bookingDateHint(page:Page){
 return page.evaluate(key=>sessionStorage.getItem(key),BOOKING_DATE_HINT_KEY);
}

const naraGuidePath='/ja/g/'+naraGuide.id;
const englishNaraGuidePath='/en/g/'+naraGuide.id;
const otherBookingGuide='66666666-6666-4666-8666-666666666666';
const bookingActor='44444444-4444-4444-8444-444444444444';
const bookingReceipt='55555555-5555-4555-8555-555555555555';
const futureDate=(days:number)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
const matchingNaraGuide={status:200,json:{ok:true,data:{status:'ready',items:[naraGuide]}}};

naraTest('Nara groups saved places before destination guides in Japanese and English',async({page})=>{
 const partial={...naraGuide,id:'55555555-5555-4555-8555-555555555555',title:'One temple',
  match:{kind:'saved_places',matchedPlaceIds:naraIds.slice(0,1)}};
 const fallback={...naraGuide,id:'66666666-6666-4666-8666-666666666666',title:'Around town',
  match:{kind:'destination',matchedPlaceIds:[]}};
 const {lookups,expectNoJourneyWrites}=await saveNaraStarter(page,'en',{
  status:200,json:{ok:true,data:{status:'ready',items:[naraGuide,partial,fallback]}},
 });
 const ja=page.getByRole('region',{name:'この端末の旅程に合うガイド'});
 await expect(ja.locator('h3')).toHaveText([naraGuide.title,partial.title,'この目的地のほかのガイド',fallback.title]);
 await expect(ja.locator('li p:first-of-type')).toHaveText(['保存した2か所のうち2か所を掲載','保存した2か所のうち1か所を掲載','目的地の一致・立ち寄り先を確認してください']);
 const [draft]=await stored(page);
 expect(draft.days[0].stops.map((stop:{placeId:string})=>stop.placeId)).toEqual(naraIds);
 // Reopen the same confirmed data without the Japanese presentation override.
 delete draft.presentationLocale;
 await page.evaluate(value=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('kinnso_guest_drafts_v1',1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
   const tx=open.result.transaction('trips','readwrite');
   tx.objectStore('trips').put(value);
   tx.oncomplete=()=>resolve();
   tx.onabort=()=>reject(tx.error);
   open.result.close();
  };
 }),draft);
 await page.goto('/en/trips');
 await showSavedTrips(page,true).click();
 await continueEditing(page,draft.title,true);
 const en=page.getByRole('region',{name:'Guides for this device trip'});
 await expect(en.locator('h3')).toHaveText([naraGuide.title,partial.title,'Other guides for this destination',fallback.title]);
 await expect(en.locator('li p:first-of-type')).toHaveText(['Covers 2 of your 2 saved places','Covers 1 of your 2 saved places','Destination match · Check its stops']);
 expect(lookups).toEqual(Array(lookups.length).fill(naraLookup));
 await expectNoJourneyWrites();
});

naraTest('Nara refreshes the shelf from live associations and stores the removed stop only on save',async({page})=>{
 const {lookups,expectNoJourneyWrites}=await saveNaraStarter(page,'en',matchingNaraGuide);
 const full=page.getByText('保存した2か所のうち2か所を掲載',{exact:true});
 await expect(full).toBeVisible();
 const before=lookups.length;
 const remove={name:'立ち寄り先を削除',exact:true};
 await page.getByRole('button',remove).last().click();
 const [refreshResponse]=await Promise.all([
  page.waitForResponse(matchedGuidesPath,{timeout:5000}),
  page.getByRole('dialog').getByRole('button',remove).click(),
 ]);
 await expect(page.getByRole('button',remove)).toHaveCount(1);
 await expect(page.getByText('保存した場所を掲載',{exact:true})).toBeVisible();
 expect(refreshResponse.request().method()).toBe('POST');
 expect((await refreshResponse.json()).data.items[0].match).toEqual({
  kind:'saved_places',matchedPlaceIds:naraIds.slice(0,1),
 });
 expect((await stored(page))[0].days[0].stops).toMatchObject(naraIds.map(placeId=>({placeId})));
 await page.getByRole('button',{name:'端末の下書きを保存',exact:true}).click();
 await expect(page.getByRole('status',{name:'端末の下書きの状態',exact:true})).toContainText('端末の下書きを保存しました');
 await expect(page.getByText('保存した場所を掲載',{exact:true})).toBeVisible();
 // Development remounts can replay the effect. Every request must use the new snapshot.
 const refreshed=lookups.slice(before);
 expect(refreshed.length).toBeGreaterThan(0);
 for(const lookup of refreshed)expect(lookup).toEqual({...naraGuideContext,placeIds:naraIds.slice(0,1)});
 expect((await stored(page))[0].days[0].stops).toMatchObject([{placeId:naraIds[0]}]);
 await expectNoJourneyWrites();
});

async function mockNaraBooking(context:BrowserContext,initiallySignedIn:boolean){
 // The home config's local backend has no published-guide rows. Mount the actual
 // booking panel at the matched guide URL using the same bundle pattern as trip-intent-loop.
 const bundle=await build({
  stdin:{resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx',contents:`
   import {createRoot} from 'react-dom/client';
   import {BookingRequestPanel} from './app/travel/BookingRequestPanel';
   createRoot(document.getElementById('root')).render(
    <BookingRequestPanel guideId={window.location.pathname.split('/').at(-1)!} locale={window.location.pathname.split('/')[1]} matchingHandoff measurementEnabled/>);
  `},
  bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},
 });
 let signedIn=initiallySignedIn;
 const posts:unknown[]=[];
 const journeyPosts:string[]=[];
 context.on('request',request=>{
  if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/journey-flow')journeyPosts.push(request.url());
 });
 await context.route(url=>url.pathname===naraGuidePath||url.pathname===englishNaraGuidePath||url.pathname===`/en/g/${otherBookingGuide}`,route=>route.fulfill({
  contentType:'text/html',body:`<!doctype html><html lang="en"><h1>${naraGuide.title}</h1><main id="root"></main><script src="/nara-booking-fixture.js"></script></html>`,
 }));
 await context.route('**/nara-booking-fixture.js',route=>route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}));
 await context.route('**/api/booking-requests',async route=>{
  const request=route.request();
  if(request.method()==='GET')return route.fulfill(signedIn
   ? {json:{ok:true,data:{actorId:bookingActor,items:[]}}}
   : {status:401,json:{ok:false}});
  expect(request.method()).toBe('POST');
  posts.push(request.postDataJSON());
  expect(request.headers()['x-kinnso-journey-flow']).toBeUndefined();
  return route.fulfill({status:201,json:{ok:true,data:{id:bookingReceipt}}});
 });
 await context.route(url=>[naraGuide.id,otherBookingGuide].some(id=>url.pathname===`/api/guides/${id}/unavailable`),route=>route.fulfill({
  json:{ok:true,data:{ranges:[{startsOn:futureDate(90),endsOn:futureDate(91)}]}},
 }));
 await context.route('**/api/journey-flow',route=>route.fulfill({json:{ok:true}}));
 return {posts,journeyPosts,signIn:()=>{signedIn=true;}};
}

naraTest('saved trip dates reach the matching guide after sign-in and reload',async({page,context})=>{
 const startsOn=futureDate(60),endsOn=futureDate(61);
 const booking=await mockNaraBooking(context,false);
 const {heading,expectNoJourneyWrites}=await saveNaraStarter(page,'en',matchingNaraGuide,startsOn);
 await page.getByRole('button',{name:'日を追加',exact:true}).click();
 const secondDay=page.getByRole('group',{name:'保存済み：2日目',exact:true});
 await secondDay.getByRole('textbox',{name:'下書きの日のタイトル',exact:true}).fill('Second Nara day');
 await page.getByRole('button',{name:'端末の下書きを保存',exact:true}).click();
 await expect.poll(async()=>(await stored(page))[0]?.days.length).toBe(2);
 await expect(page.getByRole('status',{name:'端末の下書きの状態',exact:true})).toContainText('端末の下書きを保存しました');
 const drafts=await stored(page);
 expect(drafts).toHaveLength(1);
 expect(drafts[0]).toMatchObject({origin:'manual',startDate:startsOn,guideContext:naraGuideContext,
  days:[{offset:0},{offset:1,title:'Second Nara day'}]});
 expect(await bookingDateHint(page)).toBeNull();
 await expect(heading).toBeVisible();
 await expectNoJourneyWrites();
 const guideLink=page.getByRole('link',{name:'合うガイドを開く',exact:true});
 await expect(guideLink).toHaveAttribute('href',naraGuidePath);
 const beforeClick=Date.now();
 await guideLink.click();
 await expect(page).toHaveURL(url=>url.pathname===naraGuidePath&&!url.search&&!url.hash);
 const action=page.getByRole('button',{name:'Use dates from my saved trip',exact:true});
 await expect(page.getByRole('link',{name:'Sign in to request a date',exact:true})).toHaveAttribute('href','/en/sign-in?next='+encodeURIComponent(englishNaraGuidePath));
 await expect(action).toHaveCount(0);
 const rawHint=await bookingDateHint(page);
 const hint=JSON.parse(rawHint!);
 expect(hint).toEqual({version:1,guideId:naraGuide.id,startsOn,endsOn,expiresAt:expect.any(Number)});
 expect(hint.expiresAt).toBeGreaterThanOrEqual(beforeClick+30*60_000);
 expect(hint.expiresAt).toBeLessThanOrEqual(Date.now()+30*60_000);
 await expectNoJourneyWrites();

 booking.signIn();
 await page.reload();
 await expect(action).toBeVisible();
 await expect(page.getByTestId('booking-request-unavailable')).toContainText(futureDate(90));
 expect(await bookingDateHint(page)).toBe(rawHint);
 await expectNoJourneyWrites();
 await page.reload();
 await expect(action).toBeVisible();
 expect(await bookingDateHint(page)).toBe(rawHint);
 await expectNoJourneyWrites();
 const start=page.getByTestId('booking-request-start'),end=page.getByTestId('booking-request-end');
 const party=page.getByTestId('booking-request-party'),note=page.getByTestId('booking-request-note');
 await expect(start).not.toHaveValue(startsOn);
 await expect(end).toHaveValue('');
 await party.selectOption('4');
 await note.fill('Meet at the station');
 await action.click();
 await expect(start).toHaveValue(startsOn);
 await expect(end).toHaveValue(endsOn);
 await expect(party).toHaveValue('4');
 await expect(note).toHaveValue('Meet at the station');
 await expect(action).toHaveCount(0);
 expect(await bookingDateHint(page)).toBeNull();
 expect(booking.posts).toEqual([]);
 await expectNoJourneyWrites();

 await page.getByRole('button',{name:'Send request',exact:true}).click();
 await expect(page.getByTestId('booking-request-message')).toHaveText('Request saved. Check My requests for the latest status.');
 expect(booking.posts).toEqual([{guideId:naraGuide.id,startsOn,endsOn,partySize:4,message:'Meet at the station',
  requestId:expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)}]);
 expect(booking.journeyPosts).toEqual([]);
 await expectNoJourneyWrites((booking.posts[0] as {requestId:string}).requestId);
});

naraTest('booking date hint removes invalid records and preserves another guide’s live hint',async({page,context})=>{
 const booking=await mockNaraBooking(context,true);
 await page.goto(englishNaraGuidePath);
 const action=page.getByRole('button',{name:'Use dates from my saved trip',exact:true});
 const submit=page.getByRole('button',{name:'Send request',exact:true});
 await expect(submit).toBeEnabled();
 const current={version:1,guideId:naraGuide.id,startsOn:futureDate(60),endsOn:futureDate(61),expiresAt:Date.now()+600_000};
 for(const raw of [
  JSON.stringify({...current,expiresAt:Date.now()-1}),
  '{malformed',
  JSON.stringify({...current,expiresAt:Date.now()+31*60_000}),
  JSON.stringify({...current,startsOn:futureDate(-1),endsOn:futureDate(1)}),
 ]){
  await page.evaluate(({key,raw})=>sessionStorage.setItem(key,raw),{key:BOOKING_DATE_HINT_KEY,raw});
  await page.reload();
  await expect(submit).toBeEnabled();
  await expect(action).toHaveCount(0);
  await expect(page.getByTestId('booking-request-start')).not.toHaveValue(current.startsOn);
  await expect(page.getByTestId('booking-request-end')).toHaveValue('');
  await expect.poll(()=>bookingDateHint(page)).toBeNull();
 }
 const raw=JSON.stringify({...current,guideId:otherBookingGuide});
 await page.evaluate(({key,raw})=>sessionStorage.setItem(key,raw),{key:BOOKING_DATE_HINT_KEY,raw});
 await page.reload();
 await expect(submit).toBeEnabled();
 await expect(action).toHaveCount(0);
 await expect(page.getByTestId('booking-request-start')).not.toHaveValue(current.startsOn);
 await expect(page.getByTestId('booking-request-end')).toHaveValue('');
 expect(await bookingDateHint(page)).toBe(raw);
 await page.goto(`/en/g/${otherBookingGuide}`);
 await expect(action).toBeVisible();
 await page.reload();
 await expect(action).toBeVisible();
 expect(await bookingDateHint(page)).toBe(raw);
 await action.click();
 await expect(page.getByTestId('booking-request-start')).toHaveValue(current.startsOn);
 await expect(page.getByTestId('booking-request-end')).toHaveValue(current.endsOn);
 expect(await bookingDateHint(page)).toBeNull();
 expect(booking.posts).toEqual([]);
 expect(booking.journeyPosts).toEqual([]);
});

naraTest('booking date hint is absent on an ordinary new-tab Nara starter guide open',async({page,context})=>{
 const booking=await mockNaraBooking(context,true);
 const startsOn=futureDate(60);
 const {expectNoJourneyWrites}=await saveNaraStarter(page,'en',matchingNaraGuide,startsOn);
 const guideLink=page.getByRole('link',{name:'合うガイドを開く',exact:true});
 await expect(guideLink).toBeVisible();
 const [guide]=await Promise.all([context.waitForEvent('page'),guideLink.click({button:'middle'})]);
 await expect(guide).toHaveURL(url=>url.pathname===naraGuidePath&&!url.search&&!url.hash);
 expect(await bookingDateHint(guide)).toBeNull();
 expect(await bookingDateHint(page)).toBeNull();
 // A native popup can load before Playwright attaches its route interceptor.
 // Revisit the same URL to exercise the fixture without injecting a trip hint.
 await guide.reload();
 await expect(guide.getByTestId('booking-request-submit')).toBeEnabled();
 await expect(guide.getByRole('button',{name:'保存した旅行の日程を使う',exact:true})).toHaveCount(0);
 await expect(guide.getByRole('button',{name:'Use dates from my saved trip',exact:true})).toHaveCount(0);
 await expect(guide.getByTestId('booking-request-start')).not.toHaveValue(startsOn);
 await expect(guide.getByTestId('booking-request-end')).toHaveValue('');
 expect(await bookingDateHint(guide)).toBeNull();
 expect(await bookingDateHint(page)).toBeNull();
 expect(booking.posts).toEqual([]);
 expect(booking.journeyPosts).toEqual([]);
 await expectNoJourneyWrites();
 await guide.close();
});

for(const locale of ['en','zh-HK'])naraTest(`a confirmed Nara starter shows its device guide shelf after save and reopen without journey writes in ${locale}`,async({page})=>{
 const en=locale==='en';
 const {heading,lookups,expectNoJourneyWrites}=await saveNaraStarter(page,locale,{status:200,json:{ok:true,data:{status:'ready',items:[naraGuide]}}});
 const guidePath=`/ja/g/${naraGuide.id}`;
 await page.route(url=>url.pathname===guidePath,route=>route.fulfill({contentType:'text/html',body:`<h1>${naraGuide.title}</h1>`}));
 async function openNaraGuide(){
  await expect(heading).toBeVisible();
  const link=page.getByRole('link',{name:'合うガイドを開く',exact:true});
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href',guidePath);
  await expect(page.getByText('作者 @nara-creator',{exact:true})).toBeVisible();
  await link.click();
  await page.waitForURL(url=>url.pathname===guidePath);
  expect(new URL(page.url()).hash).toBe('');
  await expectNoJourneyWrites();
 }
 const drafts=await stored(page);
 expect(drafts).toHaveLength(1);
 const [draft]=drafts;
 expect(draft.guideContext).toEqual(naraGuideContext);
 expect(draft).not.toHaveProperty('tripIntent');
 expect(draft).not.toHaveProperty('destinationId');
 await openNaraGuide();

 await page.goto(`/${locale}/trips`);
 await showSavedTrips(page,en).click();
 const beforeEdit=lookups.length;
 await continueEditing(page,draft.title,en);
 await openNaraGuide();
 expect(lookups.slice(beforeEdit)).toContainEqual(naraLookup);
});

for(const locale of ['en','zh-HK'])for(const {name,status,json} of [
 {name:'a confirmed Nara starter shows the empty guide shelf message',status:200,json:{ok:true,data:{status:'empty',items:[]}}},
 {name:'a confirmed Nara starter hides the guide shelf on a 403 response',status:403,json:{ok:false,code:'FORBIDDEN',retryable:false,requestId:'44444444-4444-4444-8444-444444444444'}},
])naraTest(`${name} in ${locale}`,async({page})=>{
 const {heading,expectNoJourneyWrites}=await saveNaraStarter(page,locale,{status,json});
 const empty=page.getByText('この目的地に合う公開ガイドはまだありません。',{exact:true});
 if(status===200){
  await expect(heading).toBeVisible();
  await expect(empty).toBeVisible();
 }else{
  await expect(heading).toHaveCount(0);
  await expect(empty).toHaveCount(0);
 }
 await expect(page.locator('a[href*="/g/"]')).toHaveCount(0);
 await expectNoJourneyWrites();
});

naraTest('a Japanese reviewed Place opens separately from a dirty starter itinerary',async({page,context})=>{
 await openNaraStarter(page,'en');
 const title=page.getByRole('textbox',{name:'旅程名',exact:true});
 await title.fill('My edited Nara trip');
 await expect(title).toHaveValue('My edited Nara trip');
 const place=page.getByRole('region',{name:'確認済みのルート',exact:true}).getByRole('link',{name:'興福寺',exact:true});
 await expect(place).toHaveAttribute('href','/ja/places/q1070863');
 await expect(place).toHaveAttribute('target','_blank');
 const url=page.url();
 await context.route('**/ja/places/q1070863',route=>route.fulfill({body:'Place reference'}));
 const [reference]=await Promise.all([page.waitForEvent('popup'),place.click()]);
 await expect(reference).toHaveURL(/\/ja\/places\/q1070863$/);
 await reference.close();
 await expect(page).toHaveURL(url);
 await expect(title).toHaveValue('My edited Nara trip');
 await page.getByRole('link',{name:'保存した端末の旅程を見る',exact:true}).click();
 const guard=page.getByRole('dialog',{name:'未保存の端末下書き',exact:true});
 await expect(guard).toBeVisible();
 await guard.getByRole('button',{name:'編集を続ける',exact:true}).click();
 await expect(title).toHaveValue('My edited Nara trip');
 expect(await stored(page)).toEqual([]);
});

test('leaving an unsaved itinerary uses the existing device-draft navigation guard',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('link',{name:'View saved device trips',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Unsaved device draft',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Continue editing',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'Trip note (optional)',exact:true})).toHaveValue('PRIVATE_TRIP_NOTE');
 expect(await stored(page)).toEqual([]);
 await page.getByRole('link',{name:'View saved device trips',exact:true}).click();
 await page.getByRole('button',{name:'Discard unsaved edits',exact:true}).click();
 await expect(page).toHaveURL(/\/en\/trips$/);
 expect(await stored(page)).toEqual([]);
});

test('Save and leave acknowledges the confirmed itinerary before opening the original trip screen',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('link',{name:'View saved device trips',exact:true}).click();
 await page.getByRole('dialog',{name:'Unsaved device draft',exact:true}).getByRole('button',{name:'Save and leave',exact:true}).click();
 await expect(page).toHaveURL(/\/en\/trips$/);
 expect(await stored(page)).toHaveLength(1);
});

test('an account change during a pending storage open cancels the save and cannot restore private text',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await holdNextDraftOpen(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).tripOpenReady)).toBe(true);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kinnso:account-invalidated',{detail:{ownerId:'different-account'}})));
 await expect(page.getByRole('textbox',{name:'Trip note (optional)',exact:true})).toHaveCount(0);
 await page.evaluate(()=>(window as any).releaseTripOpen());
 await expect.poll(()=>page.evaluate(()=>(window as any).tripOpenClosed)).toBe(true);
 expect(await stored(page)).toEqual([]);
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toHaveCount(0);
});

test('an account change cancels a pending edit to an already saved device draft',async({page})=>{
 await openPlanner(page);await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 await page.getByRole('textbox',{name:'Draft private note',exact:true}).first().fill('PENDING_PRIVATE_EDIT');
 await holdNextDraftOpen(page);
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).tripOpenReady)).toBe(true);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kinnso:account-invalidated',{detail:{ownerId:'different-account'}})));
 await expect(page.getByRole('textbox',{name:'Draft private note',exact:true})).toHaveCount(0);
 await page.evaluate(()=>(window as any).releaseTripOpen());
 await expect.poll(()=>page.evaluate(()=>(window as any).tripOpenClosed)).toBe(true);
 const rows=await stored(page);expect(rows).toHaveLength(1);
 expect(rows[0].days[0].stops[0].travellerNote).toBe('PRIVATE_TRIP_NOTE');
});

test('Traditional Chinese planning saves an own itinerary and leaves account import behind sign-in',async({page})=>{
 await openPlanner(page,'zh-HK');
 await page.getByRole('textbox',{name:'行程標題',exact:true}).fill('我的海旁散步');
 await page.getByRole('textbox',{name:'時區',exact:true}).fill('Asia/Hong_Kong');
 await page.getByRole('textbox',{name:'站點，每行一個',exact:true}).fill('海旁\n咖啡店');
 await page.getByRole('button',{name:'檢視行程',exact:true}).click();
 await expect(page.getByRole('region',{name:'行程預覽',exact:true})).toContainText('日期未定');
 await page.getByRole('checkbox',{name:'我確認將此行程及筆記保存於這部裝置。',exact:true}).check();
 await page.getByRole('button',{name:'保存行程至此裝置',exact:true}).click();
 await expect(page.getByRole('status',{name:'裝置草稿狀態',exact:true})).toContainText('裝置草稿已保存');
 await expect(page.getByRole('link',{name:'登入以核對匯入',exact:true})).toHaveAttribute('href','/zh-HK/sign-in?next=%2Fzh-HK%2Ftrips');
 const rows=await stored(page);expect(rows).toHaveLength(1);expect(rows[0].startDate).toBeNull();expect(rows[0].days[0].stops[0].travellerNote).toContain('PRIVATE_PLANNING_REQUEST');
});

for(const width of [320,390,768,1280])test(`trip draft preview fits ${width}px`,async({page},testInfo)=>{
 await page.setViewportSize({width,height:850});await openPlanner(page);await fillPlanner(page);
 await addDay(page,2,'Market day','Night market\nTea');
 await page.getByRole('button',{name:'Review itinerary',exact:true}).click();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.screenshot({path:testInfo.outputPath(`trip-preview-${width}.png`),fullPage:true});
});

const placeIntentPath='/en/workroom/plan?planSource=place&cityId=Q1490&placeId=Q615183';

test('a place selection stages editable text only on request and can be cleared at 320px',async({page})=>{
 await page.setViewportSize({width:320,height:850});
 const writes:string[]=[];
 page.on('request',request=>{if(request.method()==='POST')writes.push(new URL(request.url()).pathname);});
 await page.goto(placeIntentPath);
 const question=page.getByRole('textbox',{name:'What would you like to work on?'});
 await expect(page.getByRole('heading',{name:'Sensō-ji · Tokyo',exact:true})).toBeVisible();
 await expect(question).toBeEmpty();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 await page.getByRole('button',{name:'Start with this place',exact:true}).click();
 await expect(question).toHaveValue(/Sensō-ji.*Tokyo/);
 await expect(question).toBeFocused();
 expect(writes).toEqual([]);
 await page.getByRole('button',{name:'Change destination',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Sensō-ji · Tokyo',exact:true})).toHaveCount(0);
 await expect(question).toBeEmpty();
 await expect(page).toHaveURL(/\/en\/workroom\/plan$/);
 await page.reload();
 await expect(page.getByRole('heading',{name:'Sensō-ji · Tokyo',exact:true})).toHaveCount(0);
});

test('a selected place is retained on device through recovery and another save',async({page})=>{
 await page.goto(placeIntentPath);
 await page.getByRole('button',{name:'Start with this place',exact:true}).click();
 await page.getByRole('button',{name:'Start a conversation'}).click();
 await page.getByRole('button',{name:'Review brief',exact:true}).click();
 await page.getByRole('button',{name:'Prepare a trip draft',exact:true}).click();
 await fillPlanner(page);
 await page.getByRole('checkbox',{name:'I want to save this itinerary and its notes on this device.',exact:true}).check();
 await page.getByRole('button',{name:'Save itinerary on this device',exact:true}).click();
 await expect(page.getByRole('status',{name:'Device draft status',exact:true})).toContainText('Device draft saved');
 const selected={planSource:'place',cityId:'Q1490',placeId:'Q615183',destinationId:null,locale:'en'};
 expect((await stored(page))[0].tripIntent).toEqual(selected);
 await page.goto('/en/trips');
 await showSavedTrips(page).click();
 await continueEditing(page,'Harbour weekend');
 await page.getByRole('textbox',{name:'Draft stop title',exact:true}).first().fill('Revised harbour');
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();
 await expect(page.getByText('Device draft saved. Review it before confirming account import.',{exact:true})).toBeVisible();
 expect((await stored(page))[0]).toMatchObject({tripIntent:selected,days:[{stops:[{title:'Revised harbour'},{title:'Coffee'}]}]});
});

test('Studio emits planner_opened once for a consented selection and keeps rendering if the writer is unavailable',async({page})=>{
 const posts:Record<string,unknown>[]=[];
 await page.route('**/api/journey-flow',async route=>{
  posts.push(route.request().postDataJSON());
  await route.fulfill({status:503});
 });
 await page.goto('/en/workroom/plan');
 const selected={planSource:'place',cityId:'Q1490',placeId:'Q615183',destinationId:null,locale:'en'};
 const flowId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 await page.evaluate(({selected,flowId,keys})=>{
  const expiresAt=Date.now()+600_000;
  localStorage.setItem(keys.decision,'accepted');
  localStorage.setItem(keys.version,'v2:'+expiresAt);
  localStorage.setItem(keys.flow,JSON.stringify({id:flowId,context:{...selected,destinationId:'22222222-2222-4222-8222-222222222222'},source:'unknown',createdAt:new Date().toISOString(),expiresAt}));
 },{selected,flowId,keys:{version:analyticsConsentVersionKey,decision:analyticsConsentDecisionKey,flow:journeyTrackingKeys[0]}});
 for(const path of [placeIntentPath+'&cityId=Q1490',
  '/en/workroom/plan?planSource=answer&cityId=Q1490&topic=osaka-castle-approaches',
  '/en/workroom/plan?planSource=place&cityId=Q1490&placeId=Q183536']){
  await page.goto(path);
  await expect(page.getByRole('textbox',{name:'What would you like to work on?'})).toBeVisible();
  await expect(page.getByText('Planning around',{exact:true})).toHaveCount(0);
  expect(posts).toEqual([]);
 }
 await page.goto(placeIntentPath);
 await expect(page.getByRole('heading',{name:'Sensō-ji · Tokyo',exact:true})).toBeVisible();
 await expect.poll(()=>posts).toEqual([{flowId,stage:'planner_opened',context:selected,source:'unknown'}]);
 await page.reload();
 await page.getByRole('button',{name:'Start with this place',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'What would you like to work on?'})).toHaveValue(/Sensō-ji/);
 expect(posts).toHaveLength(1);
 await page.getByRole('button',{name:'Change destination',exact:true}).click();
 await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key),journeyTrackingKeys[0])).toBeNull();
});
