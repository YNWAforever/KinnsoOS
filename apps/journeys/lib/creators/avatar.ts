export const AVATAR_BUCKET = 'kinnso-creator-avatars';
export const AVATAR_MAX_BYTES = 3 * 1024 * 1024;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sourcePattern = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.source$/i;
const finalPattern = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/i;

export function avatarSourcePath(actorId: string, id: string): string {
  if (!uuidPattern.test(actorId) || !uuidPattern.test(id)) throw new Error('invalid_avatar');
  return `${actorId.toLowerCase()}/${id.toLowerCase()}.source`;
}
export function avatarFinalPath(sourcePath: string): string {
  if (!sourcePattern.test(sourcePath)) throw new Error('invalid_avatar');
  return sourcePath.replace(/\.source$/i, '.webp');
}
export function avatarSourceOwnedBy(path: string, actorId: string): boolean {
  return sourcePattern.test(path) && path.toLowerCase().startsWith(actorId.toLowerCase() + '/');
}
export function avatarPathOwnedBy(path: string, actorId: string): boolean {
  return finalPattern.test(path) && path.toLowerCase().startsWith(actorId.toLowerCase() + '/');
}
export function avatarPublicUrl(origin: string, path: string): string {
  if (!finalPattern.test(path)) throw new Error('invalid_avatar');
  return `${origin.replace(/\/$/, '')}/storage/v1/object/public/${AVATAR_BUCKET}/${path}`;
}
export function creatorAvatarUrl(origin: string, value: unknown): string | null {
  return typeof value === 'string' && finalPattern.test(value) ? avatarPublicUrl(origin, value) : null;
}
