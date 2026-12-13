import type {Version} from '../../../../lib/newsroom/contracts';
import {categories, formatDate, languages, type Article, type T, type UiLocale} from './model';
import {Dialog} from './Controls';
import {Cover} from './Photos';
import s from './editorial.module.css';

type Panel = {t: T; close: () => void; doc: Article};

function Blocks({body}: {body: string}) {
  return body.trim().split(/\n\s*\n/).map((block, i) => {
    const part = block.trim();
    if (!part.includes('\n') && part.startsWith('### ')) return <h4 key={i}>{part.slice(4)}</h4>;
    if (!part.includes('\n') && part.startsWith('## ')) return <h3 key={i}>{part.slice(3)}</h3>;
    return part.trim() && <p key={i}>{part}</p>;
  });
}

export function Preview({doc, t, close}: Panel) {
  const {draft, photo, detail: {edition}} = doc;
  return <Dialog t={t} title={t('Private preview', '私人預覽')} close={close}>
    <article className={s.preview} lang={edition.locale}>
      <small>{categories(t)[edition.category]} · {languages[edition.locale]}</small>
      <h2>{draft.title || t('Untitled', '未命名')}</h2>
      <p>{draft.description}</p>
      <strong>{draft.author}</strong>
      {photo && <figure><Cover photo={photo} alt={draft.alt}/><figcaption>{photo.credit}</figcaption></figure>}
      {edition.imported && !draft.photoId && <small>{t('The original cover is retained on the public page.', '公開頁面會保留原有封面。')}</small>}
      <Blocks body={draft.body}/>
    </article>
  </Dialog>;
}

export function History({doc, t, close, locale, restore, dirty}: Panel & {
  locale: UiLocale; restore: (version: Version) => void; dirty: boolean;
}) {
  const actions: Record<string, string> = {
    save: t('Saved', '已儲存'), review: t('In review', '待審核'), publish: t('Published', '已發佈'),
    withdraw: t('Withdrawn', '已下架'), restore: t('Restored', '已還原'),
  };
  return <Dialog t={t} title={t('Version history', '版本記錄')} close={close}>
    {dirty && <p>{t('Save your edits before restoring a version.', '請先儲存修改，然後還原版本。')}</p>}
    {doc.detail.history.map(v => <div key={v.revision} className={s.version}>
      <div><small>v{v.revision} · {actions[v.action] ?? v.action} · {formatDate(v.updatedAt, locale)}</small>
        <p>{v.title || t('Untitled', '未命名')}</p></div>
      {v.revision === doc.detail.edition.revision ? <strong>{t('Current', '目前')}</strong>
        : <button disabled={dirty} onClick={() => restore(v)}>{t('Restore', '還原')}</button>}
    </div>)}
  </Dialog>;
}

export type Decision = {action: 'publish' | 'withdraw'} | {action: 'restore'; version: Version};
export function Confirm({doc, t, close, decision, confirm}: Panel & {decision: Decision; confirm: () => void}) {
  const {edition} = doc.detail;
  const {action} = decision;
  const title = action === 'publish' ? t('Publish this edition?', '確認發佈此版本？')
    : action === 'withdraw' ? t('Withdraw the live edition?', '確認下架線上版本？')
    : t('Restore as a draft?', '還原為草稿？');
  return <Dialog t={t} title={title} close={close}>
    <strong>{decision.action === 'restore' ? decision.version.title : edition.draft.title}</strong>
    <p>{categories(t)[edition.category]} / {edition.slug} · {languages[edition.locale]}
      {' · v'}{decision.action === 'restore' ? decision.version.revision : edition.revision}</p>
    <p>{action === 'publish' ? t('This reviewed version will become public immediately in this language.', '此審核版本將立即以所選語言公開。')
      : action === 'withdraw' ? t('The currently public version in this language will be taken offline, even if the draft above is different.', '此語言現時公開的版本將立即下架，即使上方草稿與線上版本不同。')
      : t('This creates a new private draft from the selected revision. The public page stays unchanged.', '將以所選版本建立新私人草稿。公開頁面維持不變。')}</p>
    <div className={s.row}>
      <button onClick={close}>{t('Cancel', '取消')}</button>
      <button className={action === 'withdraw' ? s.danger : s.orange} onClick={confirm}>
        {action === 'publish' ? t('Confirm publication', '確認發佈') : action === 'withdraw' ? t('Confirm withdrawal', '確認下架') : t('Restore draft', '還原草稿')}
      </button>
    </div>
  </Dialog>;
}
