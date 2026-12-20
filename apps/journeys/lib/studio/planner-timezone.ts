import {tripScheduleIssue} from '../trips/input-validation.ts';

export function plannerTimezone(destination: string, device: string): string {
  if (tripScheduleIssue(destination, null) === null) return destination;
  if (tripScheduleIssue(device, null) === null) return device;
  return 'UTC';
}
