'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { PublicLanguage } from './public-language';
import { matchPlannerGuides, type PlannerCatalogue } from './localized-information-planner-match';

type Labels = typeof import('./localized-information-copy.json')['en']['agent'];

// The field is usable in server HTML. Enable submission once React owns the form.
const subscribeToHydration = () => () => {};
const onClient = () => true;
const onServer = () => false;

export function PublicPlannerForm({ locale, catalogue, labels }: {
  locale: PublicLanguage; catalogue: PlannerCatalogue; labels: Labels;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const canSubmit = useSyncExternalStore(subscribeToHydration, onClient, onServer);
  const [question, setQuestion] = useState('');
  const [invalid, setInvalid] = useState(false);
  const answer = useMemo(() => matchPlannerGuides(question, locale, catalogue.guides), [question, locale, catalogue.guides]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.current?.value.trim() ?? '';
    setInvalid(!text || text.length > 200);
    setQuestion(text && text.length <= 200 ? text : '');
  }

  function nextQuestion() {
    if (input.current) input.current.value = '';
    setQuestion('');
    setInvalid(false);
    input.current?.focus();
  }

  let status = '';
  if (!catalogue.available) status = labels.unavailable;
  else if (invalid) status = labels.invalid;
  else if (question) {
    status = answer.guides.length ? (answer.destinationMatch ? labels.places : labels.results) : labels.noMatch;
  }

  return (
    <>
      <p>{labels.intro}</p>
      <form className="k-form" autoComplete="off" onSubmit={submit}>
        <label htmlFor="public-travel-question">{labels.question}</label>
        {/* Deliberately unnamed: even a native form submission before hydration
            cannot serialize the question into navigation or a request body. */}
        <textarea ref={input} id="public-travel-question" rows={3} maxLength={200} required
          placeholder={labels.placeholder}
          aria-invalid={invalid || undefined} aria-describedby={invalid ? 'public-planner-status' : undefined} />
        <button className="k-btn primary" type="submit" disabled={!canSubmit}>{labels.send}</button>
      </form>
      <div id="public-planner-status" role="status" aria-live="polite" aria-atomic="true">
        {question && <p>{labels.reply} · <q>{question}</q></p>}
        {status && <p>{status}</p>}
      </div>
      {answer.guides.length > 0 && (
        <ul aria-label={labels.results}>
          {answer.guides.map(guide => (
            <li key={guide.id}>
              <Link prefetch={false} className="public-content-link" href={`/${locale}/g/${guide.id}`}>{guide.title}</Link>
              <p>{guide.city}</p>
              {guide.summary && <p>{guide.summary}</p>}
            </li>
          ))}
        </ul>
      )}
      <div className="k-actions">
        {question && <button className="k-btn" type="button" onClick={nextQuestion}>{labels.next}</button>}
        {!catalogue.available && <a className="k-btn" href={`/${locale}/agent`}>{labels.retry}</a>}
        <Link className="public-content-link" href={`/${locale}/explore`}>{labels.browse}</Link>
      </div>
      <noscript><p>{labels.noScript}</p></noscript>
    </>
  );
}