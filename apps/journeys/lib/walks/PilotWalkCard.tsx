'use client'

import Link from 'next/link'
import { useEffect, useState, useSyncExternalStore } from 'react'

import { trackWalkEvent } from '../telemetry/pilot-client'
import { clearWalkCompletion, markWalkComplete } from './device-walks'
import { syncSavedWalk } from './account-saves'
import {WalkProblem} from './WalkProblem'
import { StopNote } from './StopNote'
import { clearWalkNotes } from './stop-notes'
import {meetingText, legText} from './field-directions'
import { VisitorNote } from './VisitorNote'
import { walkStopKeys, type Walk } from './plans'

const changeEvent = 'kinnso-pilot-walk-changed'
const serverSnapshot = (): string | null => null
const stopHeadingId = (planId: string, stopId: string) => `walk-stop-${planId}-${stopId}`.replace(/[^\w-]/g, '-')

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange)
  window.addEventListener(changeEvent, onChange)
  return () => {
    window.removeEventListener('storage', onChange)
    window.removeEventListener(changeEvent, onChange)
  }
}

export function PilotWalkCard({ plan, guideHref, walkHref, savedOnly = false, returnTo, stopNotes = false, reportProblems = false }: {
  plan: Walk; walkHref?: string | null; guideHref?: string | null; savedOnly?: boolean; returnTo?: { href: string; label: string };
  stopNotes?: boolean; reportProblems?: boolean;
}) {
  const key = `kinnso:walk:v1:${plan.id}`
  const [writeFailed, setWriteFailed] = useState(false)
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  const snapshot = useSyncExternalStore(subscribe, () => {
    try {
      const generation = localStorage.getItem(key)
      if (!generation) return ''
      // Separate stop keys let travellers mark different stops concurrently in two tabs.
      // A fresh save starts a new walk even if an old tab still has a checkbox open.
      const marks = plan.stops.map(stop => {
        const checked = walkStopKeys(stop).some(id => localStorage.getItem(`${key}:${id}`) === generation)
        return checked ? '1' : '0'
      })
      return `${generation}/${marks.join('')}`
    } catch {
      return ''
    }
  }, serverSnapshot)
  const [generation, marks = ''] = (snapshot ?? '').split('/')
  const saved = Boolean(generation)
  const visited = Array.from(marks).filter(mark => mark === '1').length
  const hk = plan.locale === 'zh-hk'
  const progress = visited === plan.stops.length ? '已走完整條路線' : `已到訪 ${visited} / ${plan.stops.length} 站`

  useEffect(() => { void trackWalkEvent(plan.id, 'walk_viewed', plan.publicationId) }, [plan.id, plan.publicationId])

  function updateStorage(action: 'save' | 'remove' | 'mark', stopId?: string, checked?: boolean) {
    try {
      if (localStorage.getItem(key) === (generation || null)) {
        if (action === 'save') {
          localStorage.setItem(key, crypto.randomUUID())
          clearWalkCompletion(localStorage, plan.id)
        }
        if (action === 'remove') {
          // Earlier publications can contain stops that are absent from the current walk.
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const stopKey = localStorage.key(i)
            if (stopKey?.startsWith(`${key}:`)) localStorage.removeItem(stopKey)
          }
          localStorage.removeItem(key)
          clearWalkNotes(localStorage, plan.id)
          clearWalkCompletion(localStorage, plan.id)
        }
        if (action === 'mark' && stopId) {
          if (checked) localStorage.setItem(`${key}:${stopId}`, generation)
          else {
            const stop = plan.stops.find(candidate => candidate.id === stopId)
            if (stop) for (const id of walkStopKeys(stop)) localStorage.removeItem(`${key}:${id}`)
          }
          if (checked && visited + 1 === plan.stops.length) markWalkComplete(localStorage, plan.id)
          else if (!checked && visited === plan.stops.length) clearWalkCompletion(localStorage, plan.id)
        }
        if (action === 'save') void trackWalkEvent(plan.id, 'walk_saved', plan.publicationId)
        if (action === 'save' || action === 'remove') syncSavedWalk(plan.id, action === 'save')
        if (action === 'mark' && checked) {
          if (visited === 0) void trackWalkEvent(plan.id, 'walk_stop_visited', plan.publicationId)
          else if (visited + 1 === plan.stops.length) void trackWalkEvent(plan.id, 'walk_completed', plan.publicationId)
        }
      }
      setWriteFailed(false)
      setConfirmRemoval(false)
      window.dispatchEvent(new Event(changeEvent))
    } catch {
      setWriteFailed(true)
    }
  }

  if (savedOnly && !saved) return null
  return (
    <aside aria-labelledby="article-pilot-plan" className="k2-card mb-8 max-w-3xl text-kinnso-ink">
      <header className="border-b border-kinnso-edge bg-kinnso-cream px-5 py-5 sm:px-7">
        <h2 id="article-pilot-plan" className="k2-display scroll-mt-28 text-2xl font-semibold">{plan.title}</h2>
        <p className="mt-1 text-sm text-kinnso-muted" role="status">{saved ? progress : `步行路線 · ${plan.stops.length} 站`}</p>
        {plan.credit && <p className="walk-credit">{plan.credit.name} · 第 {plan.credit.version} 版</p>}
        {plan.fieldDirections && meetingText(plan.fieldDirections).map(line=><p key={line}>{line}</p>)}
        {!saved && <button type="button" disabled={snapshot === null} className="k2-btn-primary mt-4 disabled:opacity-60" onClick={() => updateStorage('save')}>
          {hk ? '儲存路線到此裝置' : '將路線儲存到這台裝置'}
        </button>}
        {saved && !savedOnly && <Link href={returnTo?.href ?? `/${plan.locale}/articles#article-pilot-plan`} className="inline-flex min-h-[44px] items-center text-sm font-semibold underline underline-offset-4">
          {returnTo?.label ?? (hk ? '在文章首頁查看已儲存路線' : '到文章首頁查看已儲存路線')}
        </Link>}
      </header>
      <ol className="list-decimal space-y-1 px-5 py-3 pl-11 marker:font-bold marker:text-kinnso-orangeDark sm:pl-14">
        {plan.stops.map((stop, index) => (
          <li key={stop.id} className="border-b border-kinnso-edge py-3 pl-1 last:border-0">
            <h3 className="font-bold" id={stopHeadingId(plan.id, stop.id)}>{stop.name}</h3>
            <p className="mt-1 text-sm leading-relaxed">{stop.detail}</p>
            {plan.fieldDirections && index > 0 && legText(plan.fieldDirections.legs[index-1]).map(line=><p key={line}>{line}</p>)}
            {stop.shopNote && <VisitorNote value={stop.shopNote} locale={plan.locale} />}
            {saved && <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold">
              <input type="checkbox" className="size-5 accent-kinnso-orange" aria-label={`已到訪${stop.name}`} checked={marks[index] === '1'} onChange={event => updateStorage('mark', stop.id, event.target.checked)} />已到訪
            </label>}
            {reportProblems && plan.publicationId && stop.walkStopId && <WalkProblem key={plan.publicationId+stop.walkStopId} publicationId={plan.publicationId} stopId={stop.walkStopId} stopName={stop.name}/>}
            {stopNotes && <StopNote walkId={plan.id} headingId={stopHeadingId(plan.id, stop.id)} stop={stop} />}
          </li>
        ))}
      </ol>
      <footer className="border-t border-kinnso-edge px-5 py-4 sm:px-7">
        {plan.tip && <p className="text-sm text-kinnso-muted">{plan.tip}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
          {plan.visitorInfo && <a href={plan.visitorInfo} className="inline-flex min-h-[44px] items-center text-sm font-semibold underline underline-offset-4">{plan.visitorLabel}</a>}
          {walkHref && <a href={walkHref} className="k2-btn-ghost">開啟步行路線</a>}
          {guideHref && <Link href={guideHref} className="k2-btn-ghost">{plan.credit ? '閱讀創作者攻略' : '查看及收藏路線'}</Link>}
          {saved && !confirmRemoval && <button type="button" className="min-h-[44px] text-sm text-kinnso-muted underline" onClick={() => setConfirmRemoval(true)}>移除已儲存路線</button>}
        </div>
        {saved && confirmRemoval && <div className="mt-3">
          <p className="text-sm">要從此裝置移除這條路線及到訪紀錄嗎？</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="k2-btn-ghost" onClick={() => setConfirmRemoval(false)}>保留路線</button>
            <button type="button" className="k2-btn-ghost" onClick={() => updateStorage('remove')}>確認移除</button>
          </div>
        </div>}
        {writeFailed && <p role="alert" className="mt-3 text-sm">無法在此裝置儲存變更。請檢查瀏覽器的儲存設定後再試。</p>}
      </footer>
    </aside>
  )
}
