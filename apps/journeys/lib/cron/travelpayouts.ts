import type {SupabaseClient} from '@supabase/supabase-js';

const endpoint = 'https://api.travelpayouts.com/finance/v2/get_user_actions_affecting_balance';
const pageSize = 300;
const pageLimit = 10;
const network = 'travelpayouts';

function identifier(value: unknown, limit = 256): string | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== 'string' || value.length > limit || !/^[A-Za-z0-9_.:-]+$/.test(value)) {
    throw Error('invalid identifier');
  }
  return value;
}

function amount(value: unknown) {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' && !(typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value))) {
    throw Error('invalid amount');
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) >= 1e10) throw Error('amount out of range');
  return parsed;
}

function timestamp(value: unknown) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 64 || !Number.isFinite(Date.parse(value))) {
    throw Error('invalid timestamp');
  }
  return value;
}

function normalize(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid action');
  const row = value as Record<string, unknown>;
  const id = identifier(row.action_id);
  if (!id) return null;
  const sourceState = row.action_state ?? row.state ?? 'unknown';
  if (typeof sourceState !== 'string') throw Error('invalid state');
  const state = sourceState.toLowerCase();
  const currency = row.currency ?? 'usd';
  if (typeof currency !== 'string' || !/^[a-z]{3}$/i.test(currency)) throw Error('invalid currency');
  return {
    network, external_action_id:id, campaign:identifier(row.campaign_id), sub_id:identifier(row.sub_id, 4096),
    event_state:state === 'paid' || state === 'processing' ? state :
      state === 'cancelled' || state === 'canceled' ? 'cancelled' : 'unknown',
    price_amount:amount(row.price ?? row.price_usd ?? row.price_amount),
    profit_amount:amount(row.profit ?? row.paid_profit_usd ?? row.profit_amount),
    currency:currency.toLowerCase(),
    booked_at:timestamp(row.booked_at ?? row.created_at ?? row.date),
    external_updated_at:timestamp(row.updated_at),
  };
}
type Action = NonNullable<ReturnType<typeof normalize>>;

async function readPage(response: Response): Promise<unknown[]> {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error('finance unavailable');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 2_000_000) {
      await reader.cancel();
      throw Error('oversized page');
    }
    chunks.push(value);
  }
  const data = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks)));
  if (!Array.isArray(data?.actions) || data.error || data.actions.length > pageSize) throw Error('invalid page');
  return data.actions;
}

/** Match the deployed Remix Finance v2 seven-day repair window. No writes until the last page. */
export async function fetchActions(token: string, signal: AbortSignal) {
  const from = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const actions = new Map<string, Action>();
  for (let page = 0; page < pageLimit; page++) {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({currency:'usd', limit:String(pageSize), offset:String(page * pageSize), from}).toString();
    const rows = await readPage(await fetch(url, {
      method:'GET', headers:{'X-Access-Token':token}, cache:'no-store', redirect:'error', signal,
    }));
    for (const row of rows) {
      const action = normalize(row);
      if (!action) continue;
      const previous = actions.get(action.external_action_id);
      // Duplicate IDs can cross a page boundary. Never guess which conflicting financial state won.
      if (previous) {
        if (JSON.stringify(previous) === JSON.stringify(action)) continue;
        if (!previous.external_updated_at || !action.external_updated_at) throw Error('ambiguous action');
        const delta = Date.parse(action.external_updated_at) - Date.parse(previous.external_updated_at);
        if (!delta) throw Error('ambiguous action');
        if (delta < 0) continue;
      }
      actions.set(action.external_action_id, action);
    }
    if (rows.length < pageSize) return [...actions.values()];
  }
  throw Error('incomplete finance window');
}

// Keep PostgREST filters bounded even for long sub IDs. Count checks below also
// prevent a truncated lookup from silently erasing attribution during a replay.
function* batches(values: (string | null)[]) {
  let batch: string[] = [];
  let length = 0;
  for (const value of new Set(values)) {
    if (!value) continue;
    const size = encodeURIComponent(value).length + 3;
    if (size > 6000) throw Error('oversized filter');
    if (length + size > 6000 || batch.length === 200) {
      yield batch;
      batch = [];
      length = 0;
    }
    batch.push(value);
    length += size;
  }
  if (batch.length) yield batch;
}

type Attribution = {affiliate_network_program_id:string; mission_id:string; mission_participant_id:string; creator_id:string};

export async function syncActions(service: SupabaseClient, actions: Action[], deadline: AbortSignal) {
  if (!actions.length) return 0;
  const programs = new Map<string, string>();
  for (const ids of batches(actions.map(action => action.campaign))) {
    deadline.throwIfAborted();
    const {data, error, count} = await service.from('affiliate_network_programs')
      .select('id,external_program_id', {count:'exact'}).eq('network', network).in('external_program_id', ids);
    if (error || !data || count !== data.length) throw Error('program lookup failed');
    for (const program of data) programs.set(program.external_program_id, program.id);
  }
  const links = new Map<string, Attribution>();
  for (const ids of batches(actions.map(action => action.sub_id))) {
    deadline.throwIfAborted();
    const {data, error, count} = await service.from('affiliate_partner_links')
      .select('sub_id,affiliate_network_program_id,mission_id,mission_participant_id,creator_id', {count:'exact'})
      .eq('network', network).eq('external_status', 'success').in('sub_id', ids);
    if (error || !data || count !== data.length) throw Error('link lookup failed');
    for (const link of data) {
      // Multiple original URLs may share the same sub ID, but ownership must agree.
      const previous = links.get(link.sub_id);
      if (previous && (previous.affiliate_network_program_id !== link.affiliate_network_program_id ||
          previous.creator_id !== link.creator_id || previous.mission_id !== link.mission_id ||
          previous.mission_participant_id !== link.mission_participant_id)) throw Error('ambiguous partner link');
      links.set(link.sub_id, link);
    }
  }
  const events = actions.map(({campaign, ...event}) => {
    const program = campaign ? programs.get(campaign) : undefined;
    const link = event.sub_id ? links.get(event.sub_id) : undefined;
    if (link && program && link.affiliate_network_program_id !== program) throw Error('program mismatch');
    return {
      ...event, affiliate_network_program_id:program ?? null, mission_id:link?.mission_id ?? null,
      mission_participant_id:link?.mission_participant_id ?? null, creator_id:link?.creator_id ?? null,
    };
  });
  deadline.throwIfAborted();
  const {error} = await service.from('affiliate_network_events').upsert(events, {onConflict:'network,external_action_id'});
  if (error) throw Error('event upsert failed');
  return events.length;
}
