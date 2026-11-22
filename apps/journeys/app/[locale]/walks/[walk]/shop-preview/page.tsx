import Link from 'next/link';
import {notFound} from 'next/navigation';
import {previewWalk} from '../../../../../lib/walks/DestinationWalk';
import {readPilotWalk} from '../../../../../lib/walks/published-walk';
import {ShopNoteTrial} from '../../../../../lib/walks/ShopNoteTrial';

export const metadata = {title:'分店消息預覽',robots:{index:false,follow:false}};
export default async function ShopPreview({params}: {params:Promise<{locale:string; walk:string}>}) {
  const {locale,walk} = await params;
  const plan = previewWalk(locale);
  if (!plan || plan.id !== walk) notFound();
  const result = await readPilotWalk(plan,process.env);
  if (result.state === 'missing') notFound();
  return <main className="k-page"><nav><Link href={`/${locale}/walks/${walk}`}>← 返回步行路線</Link></nav>
    <h1>分店消息預覽</h1>{result.state === 'ready' ? <ShopNoteTrial walk={result.walk}/> : <p role="alert">暫時未能載入路線。<a href={`/${locale}/walks/${walk}/shop-preview`}>重新載入</a></p>}</main>;
}
