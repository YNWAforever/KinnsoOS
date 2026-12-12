import Link from 'next/link';
import { uuid } from '../api/validation.ts';
import { PublishedText } from '../seo/catalogue-readings/PublishedText';
import { publicLanguage } from '../seo/public-language.ts';
import { actionLabels } from './labels.ts';
import { PublicActionForm } from './PublicActionForm';

// Profiles also render in the client-side Workbench. Only the route knows
// whether the server is configured. POST always checks independently.
type Props = { locale: string; available: boolean } & (
  | { action: 'creator_collab'; targetId: string; name: string }
  | { action: 'merchant_contact' | 'rsvp'; targetId: string }
  | { action: 'waitlist' }
);

export function PublicAction(props: Props) {
  const { action } = props;
  const locale = publicLanguage(props.locale);
  if (!locale) return null;
  const targetId = action === 'waitlist' ? undefined : props.targetId;
  const labels = actionLabels[locale];
  if ((action !== 'waitlist' && !uuid(targetId)) || props.available !== true) {
    if (action === 'rsvp' || action === 'waitlist') return null;
    return <div className="k-actions"><Link className="k-btn" href={`/${locale}/contact`}>{labels.contact}</Link></div>;
  }
  const form = <PublicActionForm key={[action, locale, targetId].join('/')}
    action={action} locale={locale} targetId={targetId} labels={labels} />;
  if (action === 'rsvp' || action === 'waitlist') return form;

  const [before, after] = labels.creator.split('{name}');
  return (
    <details key={targetId} style={{ marginBlock: '1rem', maxWidth: '32rem', overflowWrap: 'anywhere' }}>
      <summary className="k-btn" style={{ cursor: 'pointer', maxWidth: '100%', color: 'var(--accent-text)' }}>
        {props.action === 'creator_collab'
          ? <span>{before}<bdi lang=""><PublishedText>{props.name}</PublishedText></bdi>{after}</span>
          : labels.merchant}
      </summary>
      {form}
    </details>
  );
}
