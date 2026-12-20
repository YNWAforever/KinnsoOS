const handle = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;

export function isValidPublicCreatorHandle(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && handle.test(value);
}
