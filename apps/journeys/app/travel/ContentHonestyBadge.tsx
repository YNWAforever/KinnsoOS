'use client';
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { honestyLabels } from '../../lib/seo/honesty-labels.ts';
import { publicLanguage, type PublicLanguage } from '../../lib/seo/public-language.ts';
import type { GuideHonesty, GuideHonestyStatus, GuideRightsBasis } from '../../lib/content-honesty/contracts';
import { useApp } from './ui';

/**
 * Compact content-honesty badge for a published guide.
 *
 * GET /api/guides/{id}/honesty is optional: the server half may trail this UI,
 * so a missing route, an auth failure, a malformed body or a network error all
 * hide the badge instead of blocking the guide page. The four states below are
 * the only claims this component ever makes; nothing is inferred from what the
 * server did not send. Status and rights-basis values are shared with the server
 * through lib/content-honesty/contracts so the UI cannot invent a fifth state.
 */
/** The contract says sourceCount is always a number; it is widened to null so a
 *  partial payload is shown as "not provided" instead of a fabricated 0. */
type Honesty = Pick<GuideHonesty, 'status' | 'rightsBasis' | 'placeVerifiedAt'> & { sourceCount: number | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HONESTY_STATUSES: readonly GuideHonestyStatus[] = ['synthetic', 'unverified', 'attested', 'verified'];
const RIGHTS_BASES: readonly GuideRightsBasis[] = ['original', 'licensed', 'unknown'];

const WRAP_STYLE: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: '6px 10px',
  margin: '12px 0',
};
const NOTE_STYLE: CSSProperties = {
  margin: 0,
  color: 'var(--k-muted, #66736e)',
  fontSize: '0.8rem',
  lineHeight: 1.6,
};

function readRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Narrow an untrusted honesty payload; any missing state field means "render nothing". */
function readHonesty(value: unknown): Honesty | null {
  const record = readRecord(value);
  if (!record) return null;
  const status = readText(record.status);
  if (!status || !(HONESTY_STATUSES as readonly string[]).includes(status)) return null;
  const rights = readText(record.rightsBasis);
  const count = readNumber(record.sourceCount);
  return {
    status: status as GuideHonestyStatus,
    rightsBasis: rights && (RIGHTS_BASES as readonly string[]).includes(rights) ? (rights as GuideRightsBasis) : 'unknown',
    sourceCount: count !== null && count >= 0 ? Math.floor(count) : null,
    placeVerifiedAt: readText(record.placeVerifiedAt),
  };
}

/** Locale-aware date; an unparseable or absent date stays absent rather than guessed. */
function formatDate(value: string | null, locale: PublicLanguage): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-HK' : locale, {
      year: 'numeric',
      // The API stores a calendar date, so never shift it into the reader's zone.
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch {
    return null;
  }
}

export function ContentHonestyBadge({ guideId, locale, className }: { guideId: string; locale?: string; className?: string }) {
  const app = useApp();
  const [honesty, setHonesty] = useState<Honesty | null>(null);

  useEffect(() => {
    setHonesty(null);
    // The badge is optional decoration: render nothing where the runtime lacks
    // fetch/AbortController (e.g. sandboxed component harnesses) instead of throwing.
    if (!UUID.test(guideId) || typeof fetch !== 'function' || typeof AbortController !== 'function') return;
    let active = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/guides/${encodeURIComponent(guideId)}/honesty`, {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted || !response.ok) return;
        const payload: unknown = await response.json().catch(() => null);
        const record = readRecord(payload);
        if (!active || controller.signal.aborted || !record || record.ok !== true) return;
        const result = readHonesty(record.data);
        if (result) setHonesty(result);
      } catch {
        // Optional endpoint: any failure hides the badge instead of blocking the guide.
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [guideId]);

  if (!honesty) return null;
  const language = publicLanguage(locale ?? app?.locale ?? 'en');
  if (!language) throw new Error('unsupported_public_language');
  const labels = honestyLabels[language];
  const { status } = honesty;
  const chipClass = status === 'verified' ? 'k-chip green' : status === 'attested' ? 'k-chip' : 'k-chip amber';
  let note: string;
  if (status === 'verified') {
    const sources = honesty.sourceCount === null ? labels.missingSources : labels.sources(honesty.sourceCount);
    const date = formatDate(honesty.placeVerifiedAt, language);
    note = `${sources} · ${date ? labels.verifiedPlace(date) : labels.missingDate}`;
  } else {
    note = labels.note[status];
  }

  return (
    <div
      className={className ? `k-honesty ${className}` : 'k-honesty'}
      role="status"
      aria-live="polite"
      aria-label={labels.heading}
      lang={language}
      data-testid="content-honesty-badge"
      data-status={status}
      data-rights-basis={status === 'attested' ? honesty.rightsBasis : undefined}
      style={WRAP_STYLE}
    >
      <span className={chipClass} data-testid="content-honesty-label">
        {labels.status[status]}
      </span>
      {status === 'attested' && (
        <span className="k-chip" data-testid="content-honesty-rights">
          {labels.rightsBasis[honesty.rightsBasis]}
        </span>
      )}
      <p style={NOTE_STYLE} data-testid="content-honesty-note">
        {note}
      </p>
    </div>
  );
}
