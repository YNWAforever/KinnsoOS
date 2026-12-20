/** The existing validateTrip calendar round-trip and Intl zone rules, without demo-only fields. */
export function tripScheduleIssue(timezone:unknown,startDate:unknown):'date'|'timezone'|null {
 if(typeof timezone!=='string'||!timezone||timezone.length>80)return'timezone';
 try{new Intl.DateTimeFormat('en',{timeZone:timezone});}catch{return'timezone';}
 if(startDate!==null&&startDate!==undefined&&startDate!==''){
  if(typeof startDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||!Number.isFinite(Date.parse(startDate))||new Date(startDate).toISOString().slice(0,10)!==startDate)return'date';
 }
 return null;
}
export const tripScheduleErrors:Record<'date'|'timezone',readonly[string,string]>={
 date:['Choose a valid calendar date (YYYY-MM-DD). Your input is kept.','請選擇有效日期（YYYY-MM-DD），輸入已保留。'],
 timezone:['Choose a valid time zone, such as Asia/Hong_Kong. Your input is kept.','請填寫有效時區，例如 Asia/Hong_Kong，輸入已保留。'],
} as const;

export type TripStopIssue='title'|'note'|'time'|'duration';
export function tripStopPatchIssue(patch:unknown):TripStopIssue|null {
 if(!patch||typeof patch!=='object'||Array.isArray(patch))return'title';
 const value=patch as Record<string,unknown>;
 if(Object.hasOwn(value,'title')&&(typeof value.title!=='string'||!value.title.trim()||Array.from(value.title).length>200))return'title';
 if(Object.hasOwn(value,'travellerNote')&&(typeof value.travellerNote!=='string'||Array.from(value.travellerNote).length>4000))return'note';
 if(Object.hasOwn(value,'startMinuteOfDay')&&value.startMinuteOfDay!==null&&
    (typeof value.startMinuteOfDay!=='number'||!Number.isInteger(value.startMinuteOfDay)||value.startMinuteOfDay<0||value.startMinuteOfDay>1439))return'time';
 if(Object.hasOwn(value,'durationMinutes')&&value.durationMinutes!==null&&
    (typeof value.durationMinutes!=='number'||!Number.isInteger(value.durationMinutes)||value.durationMinutes<1||value.durationMinutes>1440))return'duration';
 return null;
}
export const tripStopErrors:Record<TripStopIssue,readonly[string,string]>={
 title:['Enter a stop title up to 200 characters. Your input is kept.','請填寫最多 200 字的站點名稱，輸入已保留。'],
 note:['Keep the private note within 4000 characters. Your input is kept.','私人筆記不可超過 4000 字，輸入已保留。'],
 time:['Choose a whole start minute from 0 to 1439. Your input is kept.','請選擇 0 至 1439 的整數起始分鐘，輸入已保留。'],
 duration:['Choose a whole duration from 1 to 1440 minutes. Your input is kept.','請選擇 1 至 1440 分鐘的整數停留時間，輸入已保留。'],
} as const;
