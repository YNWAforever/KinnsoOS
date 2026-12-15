'use client';

import {parseTripIntentContext, type TripIntentContext} from '../../lib/journey-flow/contracts';
import {useApp} from '../travel/ui';

export function useTripIntentContext(searchParams: URLSearchParams): TripIntentContext | null {
  const {locale} = useApp();
  return parseTripIntentContext(searchParams, locale);
}
