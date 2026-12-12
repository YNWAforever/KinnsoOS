'use client';

import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { ActionLabels } from './labels';
import type { PublicAction } from './policy';

const endpoint = '/api/public/submissions';
const subscribe = () => () => {};
type State = 'idle' | 'pending' | 'done' | 'invalid' | 'limited' | 'closed' | 'failed';

export function PublicActionForm({ action, locale, targetId, labels }: {
  action: PublicAction; locale: string; targetId?: string; labels: ActionLabels;
}) {
  // This JSON-only endpoint must never receive a native GET with contact data.
  const interactive = useSyncExternalStore(subscribe, () => true, () => false);
  const [state, setState] = useState<State>('idle');
  const pending = useRef(false);
  const enquiry = action === 'creator_collab' || action === 'merchant_contact';
  const submit = enquiry ? labels.send : action === 'rsvp' ? labels.rsvp : labels.waitlist;
  const consent = enquiry ? labels.enquiryConsent : action === 'rsvp' ? labels.rsvpConsent : labels.waitlistConsent;
  const success = enquiry ? labels.received : action === 'rsvp' ? labels.registered : labels.joined;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!interactive || pending.current) return;
    const data = new FormData(event.currentTarget);
    const body = {
      action, locale, targetId, email: data.get('email'),
      consent: data.get('consent') === 'yes', website: data.get('website'),
      ...(enquiry && { name: data.get('name'), message: data.get('message') }),
    };
    pending.current = true;
    setState('pending');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok && (await response.json())?.ok === true) setState('done');
      else if (response.status === 400) setState('invalid');
      else if (response.status === 429) setState('limited');
      else if (response.status === 404) setState('closed');
      else setState('failed');
    } catch {
      setState('failed');
    } finally {
      pending.current = false;
    }
  }

  return (
    <div style={{ maxWidth: '32rem', marginBlock: '1rem' }}>
      <div role="status">{state === 'done' ? success : state === 'closed' ? labels.closed : null}</div>
      {enquiry && (!interactive || state === 'failed' || state === 'closed') && (
        <a className="public-content-link" href={`/${locale}/contact`}>{labels.contact}</a>
      )}
      {state !== 'done' && state !== 'closed' && (
        <form hidden={!interactive} method="post" action={endpoint} onSubmit={onSubmit} aria-label={submit} aria-busy={state === 'pending'}>
          <fieldset className="k-form" disabled={!interactive || state === 'pending'}
            style={{ border: 0, padding: 0, margin: 0, minWidth: 0, gap: '0.75rem' }}>
            {enquiry && <label>{labels.name}<input name="name" autoComplete="name" maxLength={120} required /></label>}
            <label>{labels.email}<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
            {enquiry && <label>{labels.message}<textarea name="message" rows={4} minLength={10} maxLength={4000} required /></label>}
            <div className="sr-only" aria-hidden="true">
              <input type="text" name="website" autoComplete="off" tabIndex={-1} />
            </div>
            <label className="k-check-label">
              <input type="checkbox" name="consent" value="yes" required />
              {consent}
            </label>
            <button type="submit" className="k-btn primary" style={{ cursor: 'pointer' }}>
              {state === 'pending' ? labels.pending : submit}
            </button>
          </fieldset>
          {state !== 'idle' && state !== 'pending' && <p role="alert">{labels[state]}</p>}
        </form>
      )}
    </div>
  );
}
