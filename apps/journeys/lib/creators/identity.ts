/** Public creator identity validation, mirrored by the database functions. */
export const RESERVED_HANDLES = new Set([
  'admin', 'api', 'merchant', 'merchants', 'ops', 'studio', 'creator', 'creators', 'kinnso', 'kinnso-os',
  'support', 'help', 'about', 'contact', 'explore', 'sign-in', 'sign-up', 'terms', 'privacy', 'legal',
  'for-creators', 'for-merchants', 'guides', 'guide', 'articles', 'sessions', 'destinations', 'auth',
  'account', 'settings', 'workspace', 'me',
]);
const handlePattern = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;

export type IdentityIssue = 'display-name-empty' | 'display-name-long' | 'display-name-control' | 'handle-format' | 'handle-reserved';
export type IdentityCheck =
  | { ok: true; displayName: string; handle: string }
  | { ok: false; field: 'displayName' | 'handle'; issue: IdentityIssue };

export function normalizeHandle(value: string): string {
  return value.trim().toLowerCase();
}

export function checkIdentity(displayName: string, handle: string): IdentityCheck {
  const name = displayName.trim();
  if (!name) return { ok: false, field: 'displayName', issue: 'display-name-empty' };
  if (name.length > 80) return { ok: false, field: 'displayName', issue: 'display-name-long' };
  if (/[\u0000-\u001f\u007f]/.test(name)) return { ok: false, field: 'displayName', issue: 'display-name-control' };
  const normalized = normalizeHandle(handle);
  if (!handlePattern.test(normalized)) return { ok: false, field: 'handle', issue: 'handle-format' };
  if (RESERVED_HANDLES.has(normalized)) return { ok: false, field: 'handle', issue: 'handle-reserved' };
  return { ok: true, displayName: name, handle: normalized };
}

export function identityMessage(issue: IdentityIssue, locale: string): string {
  const zh = locale === 'zh-HK';
  switch (issue) {
    case 'display-name-empty': return zh ? '請輸入公開顯示名稱。' : 'Enter your public display name.';
    case 'display-name-long': return zh ? '顯示名稱最多 80 個字元。' : 'Display name must be 80 characters or fewer.';
    case 'display-name-control': return zh ? '顯示名稱不可包含控制字元。' : 'Display name cannot contain control characters.';
    case 'handle-format': return zh ? '網址代號須為 3–30 個小寫英文字母、數字或連字號，且不可在首尾。' : 'Handle must be 3–30 lowercase letters, numbers or hyphens, and cannot start or end with a hyphen.';
    case 'handle-reserved': return zh ? '此網址代號已保留，請選擇另一個。' : 'That handle is reserved. Choose another.';
  }
}
