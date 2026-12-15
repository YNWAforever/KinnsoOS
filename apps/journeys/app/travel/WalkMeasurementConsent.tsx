'use client';
import {TelemetryConsent} from './TelemetryConsent';

export function WalkMeasurementConsent({enabled, journeyMeasurementEnabled = true}: {
  enabled: boolean; journeyMeasurementEnabled?: boolean;
}) {
  return <TelemetryConsent enabled={enabled} fieldEnabled={false} journeyMeasurementEnabled={journeyMeasurementEnabled}/>;
}
