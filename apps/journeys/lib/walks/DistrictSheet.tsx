import {districtHref,type DistrictDay,type DistrictWalk} from './district-day';
import {legText} from './field-directions';
import {VisitorNote} from './VisitorNote';
import {WalkProblem} from './WalkProblem';

function DistrictSection({walk}:{walk:DistrictWalk}) {
  return <section aria-label={walk.title}>
    <h2>{walk.title}</h2><p>{walk.credit.name} · 第 {walk.credit.version} 版</p>
    <p>集合地標：{walk.fieldDirections.meeting}</p><p>實地核對日期 {walk.fieldDirections.checkedOn}</p>
    <ol>{walk.stops.map((stop,i)=><li key={stop.id}><h3>{stop.name}</h3><p>{stop.detail}</p>
      {i>0 && legText(walk.fieldDirections.legs[i-1]).map(line=><p key={line}>{line}</p>)}
      {stop.shopNote && <VisitorNote value={stop.shopNote} locale={walk.locale}/>}</li>)}</ol>
    <a className="k-text-btn" href={`/${walk.locale==='zh-hk'?'zh-HK':walk.locale}/walks/${walk.id}`}>單獨開啟「{walk.title}」</a>
  </section>;
}

export function DistrictSheet({day,interactive=false}:{day:DistrictDay;interactive?:boolean}) {
  const c=day.connection;
  const connector=`${day.first.stops[2].name} → ${day.second.stops[0].name}`;
  const minutes=[...day.first.fieldDirections.legs,...day.second.fieldDirections.legs].reduce((sum,leg)=>sum+(leg.minutes??0),c.minutes);
  return <article className="district-sheet" data-edition={day.id}><h1>{day.title}</h1>
    <p>步行共約 {minutes} 分鐘，另加各站停留時間。</p>
    <DistrictSection walk={day.first}/>
    <section aria-label="兩條路線之間"><h2>兩條路線之間</h2><p>{connector}</p>
      <p>步行約 {c.minutes} 分鐘 · {c.directions}</p><p>抵達標誌：{c.arrival}</p><p>通行情況：{c.access}</p><p>實地核對日期 {c.checkedOn}</p>
      {interactive && <WalkProblem district={{editionId:day.id,label:connector}}/>}
    </section><DistrictSection walk={day.second}/></article>;
}

export function DistrictDayLink({day,origin=''}:{day:DistrictDay;origin?:string}) {
  return <p><a className="k-btn" href={origin+districtHref(day)}>查看整日行程：{day.title}</a></p>;
}
