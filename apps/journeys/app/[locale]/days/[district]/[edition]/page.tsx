import {notFound} from 'next/navigation';
import {districtHref,readDistrictDay,type DistrictDay} from '../../../../../lib/walks/district-day';
import {DistrictSheet} from '../../../../../lib/walks/DistrictSheet';
import {withShopNotes} from '../../../../../lib/walks/shop-notes';
import {DistrictActions} from '../../../../travel/DistrictActions';
import {publicLanguage} from '../../../../../lib/seo/public-language';

export const metadata={title:'地區一日遊',robots:{index:false,follow:false}};
export default async function DistrictPage({params}:{params:Promise<{locale:string;district:string;edition:string}>}){
 const {district,edition,locale}=await params;
 let day:DistrictDay|null;
 try{day=await readDistrictDay(district,process.env);}catch{return <main className="k-page" data-district-read-failed="true"><h1>暫時未能載入行程</h1><p role="alert">請稍後重新載入。</p></main>;}
 if(!day||day.id!==edition||locale!==publicLanguage(day.locale))notFound();
 const [a,b]=await Promise.all([withShopNotes(day.first,process.env),withShopNotes(day.second,process.env)]);
 return <main className="k-page" data-offline-walk={edition}>
   <nav className="district-tools"><a href={`/${locale}/destinations/${district}`}>← 目的地</a></nav>
   <DistrictSheet interactive day={{...day,first:{...day.first,stops:a.stops},second:{...day.second,stops:b.stops}}}/>
   <DistrictActions editionId={edition} href={districtHref(day)}/>
 </main>;
}
