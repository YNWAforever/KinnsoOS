import type {Actor} from '../auth/actor';

export type AccountRole = 'traveller' | 'creator' | 'merchant' | 'ops';

export const ROLE_ORDER: AccountRole[] = ['traveller', 'creator', 'merchant', 'ops'];

export const ROLE_LABELS: Record<AccountRole, [string, string]> = {
  traveller: ['Traveller', '旅人'],
  creator: ['Creator', '創作者'],
  merchant: ['Merchant', '商戶'],
  ops: ['Operations', '營運'],
};

export type WorkspaceLink = { role: AccountRole; path: string; en: string; zh: string };

const WORKSPACE_LINKS: WorkspaceLink[] = [
  {role: 'creator', path: 'studio', en: 'Creator studio', zh: '創作者工作室'},
  {role: 'merchant', path: 'merchants/dashboard', en: 'Merchant dashboard', zh: '商戶工作台'},
  {role: 'ops', path: 'ops', en: 'Operations', zh: '營運工作台'},
];

/** Display name from the account, falling back to the email local part. */
export function actorDisplayName(actor: Pick<Actor, 'displayName' | 'email'> | null | undefined): string {
  const name = actor?.displayName?.trim();
  if (name) return name;
  const local = actor?.email?.split('@')[0]?.trim();
  return local || '';
}

export function actorInitials(actor: Pick<Actor, 'displayName' | 'email' | 'id'> | null | undefined): string {
  const name = actorDisplayName(actor);
  if (name) {
    const parts = name.split(/[\s._-]+/).filter(Boolean);
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
  }
  return actor?.id?.slice(0, 1).toUpperCase() || 'K';
}

export function actorRoles(actor: Pick<Actor, 'roles'> | null | undefined): AccountRole[] {
  if (!actor) return [];
  return ROLE_ORDER.filter(role => actor.roles.includes(role));
}

export function actorWorkspaces(actor: Pick<Actor, 'roles'> | null | undefined): WorkspaceLink[] {
  const roles = new Set(actorRoles(actor));
  return WORKSPACE_LINKS.filter(link => roles.has(link.role));
}
