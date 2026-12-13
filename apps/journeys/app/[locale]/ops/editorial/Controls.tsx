import {useEffect, useId, useRef, type ReactNode} from 'react';
import type {Brief} from '../../../../lib/newsroom/contracts';
import type {PublicLanguage} from '../../../../lib/seo/public-language';
import {languages, states, type T} from './model';
import s from './editorial.module.css';

const paths = {
  plus: 'M12 5v14M5 12h14',
  search: 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  close: 'M6 6l12 12M18 6 6 18',
  preview: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  photo: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M17 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l4 2',
  library: 'M4 4v16M9 4v16M14 5l4-1 3 15-4 1z',
  assist: 'M10 4q0 8 8 9-8 1-8 9-1-8-9-9 8-1 9-9ZM19 2v6m-3-3h6',
  left: 'M14 6l-6 6 6 6',
  right: 'M10 6l6 6-6 6',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
};
export function Icon({name}: {name: keyof typeof paths}) {
  return <svg aria-hidden="true" width="18" height="18" fill="none" stroke="currentColor"
    viewBox="0 0 24 24" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]}/>
  </svg>;
}

export function Language({label, value, change, available, t}: {
  label: string; value: PublicLanguage; change: (v: PublicLanguage) => void;
  available?: PublicLanguage[]; t: T;
}) {
  return <select aria-label={label} value={value} onChange={e => change(e.target.value as PublicLanguage)}>
    {(Object.keys(languages) as PublicLanguage[]).map(l => <option key={l} value={l} lang={l}>
      {languages[l]}{l !== value && available?.includes(l) ? t(' · available', ' · 已有版本') : ''}
    </option>)}
  </select>;
}

export function Status({state, live, t}: Pick<Brief, 'state' | 'live'> & {t: T}) {
  return <span className={s.status} data-state={state}>
    {states(t)[state]}{live && state !== 'published' && <span>{t('Live', '線上有版本')}</span>}
  </span>;
}

export function Dialog({title, children, close, t, busy = false}: {
  title: string; children: ReactNode; close: () => void; t: T; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll: true});
    };
  }, []);
  return <dialog ref={ref} className={s.dialog} aria-labelledby={id} onCancel={e => {
    e.preventDefault();
    if (!busy) close();
  }}>
    <header className={s.between}>
      <h2 id={id}>{title}</h2>
      <button type="button" disabled={busy} onClick={close} aria-label={t('Close', '關閉')}><Icon name="close"/></button>
    </header>
    <div className={s.dialogBody}>{children}</div>
  </dialog>;
}
