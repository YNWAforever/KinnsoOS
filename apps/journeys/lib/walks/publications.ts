export type PublicationStatus = 'approved' | 'revoked';

/** The operations queue keeps approvals and revocations separate; newest first is the caller's order. */
export function publicationGroups<T extends {status: PublicationStatus}>(rows: readonly T[]) {
  return {
    approved: rows.filter(row => row.status === 'approved'),
    revoked: rows.filter(row => row.status === 'revoked'),
  };
}
