'use client';
import {TelemetryConsent} from './TelemetryConsent';

export function WalkMeasurementConsent({enabled}: {enabled: boolean}) {
  return <TelemetryConsent enabled={enabled} fieldEnabled={false}/>;
}
