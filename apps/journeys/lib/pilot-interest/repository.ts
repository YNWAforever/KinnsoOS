import 'next/headers';
import { createClient } from '@supabase/supabase-js';
import { backendTarget, capabilities } from '../contracts/capabilities.ts';
import type { PilotInterestAction, PilotInterestLanguage, PilotInterestOwnRow } from './contracts.ts';
import { pilotInterestNotice, type PilotInterestNotice } from './notice.ts';

type Notice = Pick<PilotInterestNotice, 'version' | 'digest'>;
type RosterQuery = { language: PilotInterestLanguage | null; limit: number; offset: number };
type RosterItem = {
  userId: string;
  email: string | null;
  chosenLanguage: PilotInterestLanguage;
  noticeVersion: string;
  updatedAt: string;
};
type RosterPage = { total: number; nextOffset: number | null };
type Roster = RosterPage & { rows: RosterItem[] };
type RpcError = 'revision_conflict' | 'notice_changed' | 'invalid_interest_action' |
  'invalid_language' | 'invalid_notice' | 'forbidden' | 'unavailable';
type RpcResult<T> = { data: T; error?: never } | { error: { message: RpcError }; data?: never };

export function activePilotInterestNotice() {
  return capabilities(process.env).pilotInterest.mode === 'connected'
    ? pilotInterestNotice(process.env)
    : null;
}

function serviceClient() {
  const target = backendTarget(process.env);
  const key = process.env.KINNSO_SUPABASE_SECRET_KEY || process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
  if (!target || !key || key === target.key || /\s/.test(key)) return null;
  if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) {
    const claims = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString());
    if (claims.role !== 'service_role') return null;
  }
  return createClient(target.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, {
      ...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(9000),
    }) },
  });
}

type RpcArgs = {
  get_kinnso_pilot_interest: { p_actor: string };
  apply_kinnso_pilot_interest: { p_actor: string; p_expected_revision: number } & (
    | { p_action: 'withdraw' }
    | { p_action: 'join' | 'updateLanguage'; p_language: PilotInterestLanguage;
        p_notice_version: string; p_notice_digest: string }
  );
  get_kinnso_ops_pilot_interest: {
    p_actor: string; p_notice_version: string; p_notice_digest: string;
    p_language: PilotInterestLanguage | null; p_limit: number; p_offset: number;
  };
};
type RpcData = {
  get_kinnso_pilot_interest: PilotInterestOwnRow;
  apply_kinnso_pilot_interest: PilotInterestOwnRow;
  get_kinnso_ops_pilot_interest: Roster;
};

async function rpc<Name extends keyof RpcArgs>(name: Name, args: RpcArgs[Name]): Promise<RpcResult<RpcData[Name]>> {
  try {
    const result = await serviceClient()?.rpc(name, args);
    if (result && !result.error && result.data != null) return { data: result.data };
    const message = result?.error?.message;
    switch (message) {
      case 'revision_conflict':
      case 'notice_changed':
      case 'invalid_interest_action':
      case 'invalid_language':
      case 'invalid_notice':
      case 'forbidden':
        return { error: { message } };
    }
  } catch {
    // Transport and configuration failures share the same public response.
  }
  return { error: { message: 'unavailable' } };
}

export function readPilotInterest(actor: string) {
  return rpc('get_kinnso_pilot_interest', { p_actor: actor });
}

export function withdrawPilotInterest(actor: string, expectedRevision: number) {
  return rpc('apply_kinnso_pilot_interest', {
    p_actor: actor, p_action: 'withdraw', p_expected_revision: expectedRevision,
  });
}

export function acceptPilotInterest(
  actor: string,
  action: Exclude<PilotInterestAction, { action: 'withdraw' }>,
  notice: Notice,
) {
  return rpc('apply_kinnso_pilot_interest', {
    p_actor: actor, p_action: action.action, p_expected_revision: action.expectedRevision,
    p_language: action.language, p_notice_version: notice.version, p_notice_digest: notice.digest,
  });
}

export async function readOpsPilotInterest(
  actor: string, query: RosterQuery, notice: Notice,
): Promise<RpcResult<RosterPage & { items: RosterItem[] }>> {
  const result = await rpc('get_kinnso_ops_pilot_interest', {
    p_actor: actor, p_notice_version: notice.version, p_notice_digest: notice.digest,
    p_language: query.language, p_limit: query.limit, p_offset: query.offset,
  });
  if (result.error) return result;
  const { rows, total, nextOffset } = result.data;
  return { data: {
    items: rows.map(({ userId, email, chosenLanguage, noticeVersion, updatedAt }) =>
      ({ userId, email, chosenLanguage, noticeVersion, updatedAt })),
    total,
    nextOffset,
  } };
}
