import {useEffect, useRef} from 'react';
import type {SmeHandoffReceipt} from '../../../../lib/integrations/smeassistant/handoff-types';
import styles from './handoff.module.css';

export type OwnerLocale = 'en' | 'zh-HK';
export const translate = (locale: OwnerLocale) => (en: string, zh: string) => locale === 'en' ? en : zh;

export function LocalTime({value, locale}: {value: string; locale: OwnerLocale}) {
  const date = new Date(value);
  if (!Number.isFinite(+date)) return translate(locale)('Time unavailable', '時間未明');
  return <time dateTime={value}>{new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Hong_Kong', hourCycle: 'h23',
  }).format(date)} (UTC+8)</time>;
}

const marketDay = (epoch: number) => new Date(epoch + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

export function OwnerReceipt({receipt, locale, serverNow, locked, onReview, onDiscard}: {
  receipt: SmeHandoffReceipt; locale: OwnerLocale; serverNow: number | null; locked: boolean;
  onReview: () => void; onDiscard: () => void;
}) {
  const t = translate(locale);
  const {snapshot, receivedAt, reviewedAt, branchName} = receipt;
  const {offer} = snapshot;
  const market = snapshot.market === 'hk' ? t('Hong Kong', '香港') : t('Taiwan', '台灣');
  const day = serverNow === null ? null : marketDay(serverNow);
  const offerStatus = day && offer && (offer.validUntil < day ? t('Offer dates have passed', '優惠有效期已過')
    : offer.validFrom > day ? t('Offer dates have yet to start', '優惠有效期尚未開始') : null);

  return <article className={styles.receipt} aria-label={snapshot.locationName}>
    <h3>{snapshot.locationName}</h3>
    <p>{reviewedAt ? t('Kept as a private reference', '已保留作私人參考') : t('Awaiting review', '待檢視')}</p>
    <p>{t('Observed by Picks', 'Picks 接收時間')} · <LocalTime locale={locale} value={receivedAt}/></p>
    <p>{t('Recipient branch', '接收分店')} · {branchName ?? t('Company only', '僅限公司')}</p>
    <details data-testid="sme-owner-snapshot">
      <summary>{t('View source snapshot', '檢視來源快照')}</summary>
      <p className={styles.note}>
        {t('Dated source snapshot. Details may have changed. Current availability is unknown.',
          '這是當時的來源快照，資料可能已變更，目前供應情況未明。')}
      </p>
      <dl className={styles.facts}>
        <dt>{t('Source business', '來源商戶')}</dt><dd>{snapshot.businessName}</dd>
        <dt>{t('Source location', '來源地點')}</dt><dd>{snapshot.locationName}</dd>
        <dt>{t('Market', '市場')}</dt><dd>{market}</dd>
        {snapshot.address && <><dt>{t('Address', '地址')}</dt><dd>{snapshot.address}</dd></>}
        {snapshot.district && <><dt>{t('District', '地區')}</dt><dd>{snapshot.district}</dd></>}
        {snapshot.industry && <><dt>{t('Industry', '行業')}</dt><dd>{snapshot.industry}</dd></>}
      </dl>
      {offer ? <div className={styles.offer}>
        <h4>{offer.title}</h4>
        {offerStatus && <p className={styles.note}>{offerStatus}</p>}
        <dl className={styles.facts}>
          <dt>{t('Offer details', '優惠詳情')}</dt><dd>{offer.details}</dd>
          <dt>{t('Terms', '條款')}</dt><dd>{offer.terms || t('None provided', '未有提供')}</dd>
          <dt>{t('Recorded price', '快照所載價格')}</dt>
          <dd>{offer.priceAmount !== null ? offer.currency + ' ' + offer.priceAmount : t('None provided', '未有提供')}</dd>
          <dt>{t('Recorded dates (market time)', '快照所載有效期（當地時間）')}</dt>
          <dd><time dateTime={offer.validFrom}>{offer.validFrom}</time> – <time dateTime={offer.validUntil}>{offer.validUntil}</time></dd>
          <dt>{t('Source revision', '來源版本')}</dt><dd>{offer.revision}</dd>
        </dl>
      </div> : <p>{t('This snapshot contains venue details only.', '此快照只包含地點資料。')}</p>}
    </details>
    <div className={styles.actions}>
      {!reviewedAt && <button type="button" data-testid="sme-owner-review" disabled={locked} onClick={onReview}>
        {t('Mark reviewed', '標記為已檢視')}
      </button>}
      <button type="button" data-testid="sme-owner-discard" disabled={locked} onClick={onDiscard}>
        {t('Discard snapshot', '捨棄快照')}
      </button>
    </div>
  </article>;
}

export function DiscardReceipt({receipt, locale, locked, onCancel, onConfirm}: {
  receipt: SmeHandoffReceipt; locale: OwnerLocale; locked: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const t = translate(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const cancel = () => {dialog.current?.close(); onCancel();};
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="sme-discard-title" aria-describedby="sme-discard-description"
    onCancel={event => {event.preventDefault(); cancel();}}>
    <h2 id="sme-discard-title">{t('Discard this snapshot?', '捨棄此快照？')}</h2>
    <div id="sme-discard-description">
      <p>{receipt.snapshot.locationName}</p>
      <p>{t('Recipient branch', '接收分店')} · {receipt.branchName ?? t('Company only', '僅限公司')}</p>
      <p>{t('Observed by Picks', 'Picks 接收時間')} · <LocalTime locale={locale} value={receipt.receivedAt}/></p>
      <p>{t('This removes it from the private inbox.', '此快照會從私人交接紀錄移除。')}</p>
    </div>
    {locked && <p role="status">{t('Checking whether the snapshot is still in the inbox…', '正在確認快照是否仍在私人交接紀錄中…')}</p>}
    <div className={styles.actions}>
      <button type="button" onClick={cancel}>{t('Cancel', '取消')}</button>
      <button type="button" className={styles.danger} data-testid="sme-owner-confirm-discard" disabled={locked} onClick={onConfirm}>
        {t('Discard snapshot', '捨棄快照')}
      </button>
    </div>
  </dialog>;
}
