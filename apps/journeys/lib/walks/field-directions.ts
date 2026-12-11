export type FieldLeg = {
  from: string; to: string; minutes: number | null; directions: string; arrival: string;
  access: 'unchecked' | 'observed' | 'barrier'; accessNote: string;
};
export type FieldDirections = { meeting: string; checkedOn: string; legs: FieldLeg[] };
type Stop = {walkStopId?: string};

/** Reuse an observation only when the same two stops are still consecutive in the same direction. */
export function alignFieldDirections(stops: readonly Stop[], previous?: FieldDirections): FieldDirections | undefined {
  if (stops.length !== 3 || stops.some(s => !s.walkStopId)) return undefined;
  const legs = stops.slice(1).map((stop, i): FieldLeg => {
    const from = stops[i].walkStopId!, to = stop.walkStopId!;
    return previous?.legs.find(leg => leg.from === from && leg.to === to) ??
      { from, to, minutes: null, directions: '', arrival: '', access: 'unchecked', accessNote: '' };
  });
  return { meeting: previous?.legs[0]?.from === legs[0].from ? previous.meeting : '', checkedOn: previous?.checkedOn ?? '', legs };
}

export function marketToday(now = Date.now()) {
  // West Kowloon and Xinyi share UTC+8 throughout the year.
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

/** Project only the fields intended for travellers from a published snapshot. */
export function publicFieldDirections(value: unknown, stops: readonly Stop[]): FieldDirections {
  function object(input: unknown, keys: string[]): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) throw Error('guide_schema');
    return input as Record<string, unknown>;
  }
  function text(input: unknown, max: number) {
    if (typeof input !== 'string' || input.length > max) throw Error('guide_schema');
    return input;
  }
  const data = object(value, ['meeting','checkedOn','legs']);
  if (!Array.isArray(data.legs) || data.legs.length !== 2) throw Error('guide_schema');
  const legs = data.legs.map((item): FieldLeg => {
    const leg = object(item, ['from','to','minutes','directions','arrival','access','accessNote']);
    if (typeof leg.minutes !== 'number' || (leg.access !== 'observed' && leg.access !== 'unchecked' && leg.access !== 'barrier')) throw Error('guide_schema');
    return {from:text(leg.from,36),to:text(leg.to,36),minutes:leg.minutes,directions:text(leg.directions,1000),arrival:text(leg.arrival,240),access:leg.access,accessNote:text(leg.accessNote,500)};
  });
  const field = {meeting:text(data.meeting,240),checkedOn:text(data.checkedOn,10),legs};
  if (!completeDirections(field,stops)) throw Error('guide_schema');
  return field;
}

export function completeDirections(field: FieldDirections, stops: readonly Stop[]) {
  const date = new Date(field.checkedOn + 'T00:00:00Z');
  return !!field.meeting.trim() && /^\d{4}-\d{2}-\d{2}$/.test(field.checkedOn) && Number.isFinite(date.valueOf()) &&
    field.checkedOn <= marketToday() && date.toISOString().slice(0, 10) === field.checkedOn && stops.length === 3 && field.legs.length === 2 &&
    field.legs.every((leg, i) => leg.from === stops[i].walkStopId && leg.to === stops[i + 1].walkStopId &&
      Number.isInteger(leg.minutes) && leg.minutes! >= 1 && leg.minutes! <= 1440 && !!leg.directions.trim() && !!leg.arrival.trim() &&
      ((leg.access === 'unchecked' && leg.accessNote === '') || (['observed','barrier'].includes(leg.access) && !!leg.accessNote.trim())));
}

export function legText(leg: FieldLeg) {
  const access = leg.access === 'unchecked' ? '通行狀況未核實' : `${leg.access === 'barrier' ? '通行障礙' : '現場所見'}：${leg.accessNote}`;
  return [`步行約 ${leg.minutes} 分鐘 · ${leg.directions}`, `抵達標誌：${leg.arrival}`, access];
}
export function meetingText(field: FieldDirections) {
  return [`集合地標：${field.meeting}`, `步行約 ${field.legs.reduce((n, leg) => n + (leg.minutes ?? 0), 0)} 分鐘 · 實地核對日期 ${field.checkedOn}`];
}
