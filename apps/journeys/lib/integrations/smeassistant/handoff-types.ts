export type SmeHandoffBranch = { id: string; name: string };

export type SmeHandoffOffer = {
  title: string;
  details: string;
  terms: string;
  priceAmount: string | null;
  currency: 'HKD' | 'TWD' | null;
  validFrom: string;
  validUntil: string;
  revision: number;
};

export type SmeHandoffSnapshot = {
  businessName: string;
  market: 'hk' | 'tw';
  locationName: string;
  address: string | null;
  district: string | null;
  industry: string | null;
  offer: SmeHandoffOffer | null;
};

type Destination = { id: string; branchId: string | null; branchName: string | null };

export type SmeHandoffCode = Destination & {
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  usedAt: string | null;
};

export type SmeHandoffReceipt = Destination & {
  receivedAt: string;
  reviewedAt: string | null;
  snapshot: SmeHandoffSnapshot;
};

export type SmeHandoffInbox = {
  actorId: string;
  merchantId: string;
  companyName: string;
  enabled: boolean;
  branches: SmeHandoffBranch[];
  codes: SmeHandoffCode[];
  receipts: SmeHandoffReceipt[];
};

export type SmeHandoffIssued = { id: string; code: string; expiresAt: string };
export type SmeHandoffAction =
  | { action: 'issue'; merchantId: string; branchId: string | null }
  | { action: 'revoke' | 'discard' | 'review'; merchantId: string; id: string };
