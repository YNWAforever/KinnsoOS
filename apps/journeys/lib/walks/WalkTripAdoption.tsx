import Link from 'next/link';
import { walkAdoptionPath } from './adoption.ts';
import type { Walk } from './plans.ts';

/** Only an approved creator walk can be adopted with its credit; the reviewed pilot cannot. */
export function WalkTripAdoption({ walk, flowId }: { walk: Walk; flowId: string }) {
  const href = walkAdoptionPath(walk, flowId);
  if (!href || !walk.credit) return null;
  return <div className="os-walk-adoption">
    <Link className="k-btn" href={href}>加入我的行程（保留創作者署名）</Link>
    <p>套用 {walk.credit.name} 第 {walk.credit.version} 版，行程可再自行修改。</p>
  </div>;
}
