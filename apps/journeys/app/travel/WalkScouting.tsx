'use client';
import {useApp} from './ui';
import {marketToday, alignFieldDirections, type FieldDirections, type FieldLeg} from '../../lib/walks/field-directions';

type Props = { stops: {title:string; walkStopId?:string}[]; field?:FieldDirections; disabled:boolean; change:(field?:FieldDirections)=>void };
export function WalkScouting({stops, field, disabled, change}: Props) {
  const {t} = useApp();
  if (stops.length !== 3) return null;
  function editLeg(i:number, patch:Partial<FieldLeg>) {
    if (field) change({...field, legs:field.legs.map((leg,index)=>index===i?{...leg,...patch}:leg)});
  }
  return <fieldset disabled={disabled}><legend>{t('Field directions','實地步行指引')}</legend>
    <label><input type="checkbox" checked={!!field} onChange={event=>change(event.target.checked ? alignFieldDirections(stops) : undefined)} /> {t('Include scouted directions','加入實地核對的指引')}</label>
    {field && <><label>{t('Meeting landmark','集合地標')}<input maxLength={240} value={field.meeting} onChange={e=>change({...field,meeting:e.target.value})}/></label>
      <label>{t('Date checked on foot','實地核對日期')}<input type="date" max={marketToday()} value={field.checkedOn} onChange={e=>change({...field,checkedOn:e.target.value})}/></label>
      {field.legs.map((leg,i)=><fieldset key={leg.from+leg.to}><legend>{stops[i].title || i+1} → {stops[i+1].title || i+2}</legend>
        <label>{t('Walking minutes','步行分鐘')}<input type="number" min="1" max="1440" value={leg.minutes ?? ''} onChange={e=>editLeg(i,{minutes:e.target.value?Number(e.target.value):null})}/></label>
        <label>{t('Turns and crossings','轉彎及過路位置')}<textarea maxLength={1000} value={leg.directions} onChange={e=>editLeg(i,{directions:e.target.value})}/></label>
        <label>{t('Arrival cue','抵達標誌')}<input maxLength={240} value={leg.arrival} onChange={e=>editLeg(i,{arrival:e.target.value})}/></label>
        <label>{t('Access check','通行狀況')}<select value={leg.access} onChange={e=>editLeg(i,{access:e.target.value as FieldLeg['access'],accessNote:''})}>
          <option value="unchecked">{t('Not checked','未核實')}</option><option value="observed">{t('Access observed','已實地查看')}</option><option value="barrier">{t('Barrier observed','發現障礙')}</option></select></label>
        {leg.access!=='unchecked' && <label>{t('Observed conditions or alternative path','現場所見或替代路線')}<textarea maxLength={500} value={leg.accessNote} onChange={e=>editLeg(i,{accessNote:e.target.value})}/></label>}
      </fieldset>)}
    </>}
  </fieldset>;
}
