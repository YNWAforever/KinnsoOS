import type {FieldDirections} from '../walks/field-directions';
import type { Step, JobStatus } from './progress';
import type { GuideSnapshot } from '../contracts/trips';
import { request } from '../trips/repository';
export type Profile = { bio: string; niches: string[]; content_pillars: string[]; tone: string[]; languages: string[] };
export type CreatorIdentity = { displayName: string; handle: string };
export type CreatorProfileInput = CreatorIdentity & { profile: Profile };
export type CreatorSaveResult = CreatorProfileInput & { savedAt: string };
export type CreatorProgress = { step: Step; jobId: string | null; jobStatus: JobStatus | null; retryable: boolean; profile: Profile; profileReady: boolean; profilePublished: boolean; displayName?: string; handle?: string; handles: { platform: string; handle: string }[]; scanAvailable: boolean; avatarUrl?: string | null };
export type DraftContent = { days: { fieldDirections?:FieldDirections; offset: number; title: string; stops: { walkStopId?: string; studioBlockId?:string; title: string; description: string; placeId: string | null; startMinuteOfDay: number | null; durationMinutes: number | null }[] }[] };
export type DestinationOption = { slug: string; name: string };
export type DraftPayload = { title: string; city: string; summary: string; content: DraftContent; destinationSlug?: string };
export type WalkSupport = 'available' | 'legacy' | 'unavailable';
export type GuideDraft = { walkSupport?: WalkSupport; canDiscard?: boolean; walkStopIds?: Record<string,string>; studio?:import('../studio/contracts').StudioGuideBinding|null; id: string; revision: number; publishedVersion: number; sourceChanged: boolean; hasNewerDraftEdits?: boolean; updatedAt?: string; status: 'draft' | 'published'; payload: DraftPayload; title: string; city: string; summary: string; destinationSlug?: string | null };
export const emptyProfile = (): Profile => ({ bio: '', niches: [], content_pillars: [], tone: [], languages: [] });
export const emptyDraft = (): DraftPayload => ({ title: '', city: '', summary: '', content: { days: [{ offset: 0, title: '', stops: [{ walkStopId: crypto.randomUUID(), title: '', description: '', placeId: null, startMinuteOfDay: null, durationMinutes: null }] }] } });
export const creators = {
 starter: (query: string, actorId: string) => request<import('./guide-starter').GuideStarter>('/api/creator/guide-starter?' + query, 'GET', undefined, undefined, actorId),
 progress: () => request<CreatorProgress>('/api/creator/profile'),
 saveProfile: (input: CreatorProfileInput, requestId: string) => request<CreatorSaveResult>('/api/creator/profile', 'POST', { action: 'save', ...input, requestId }),
 completeSetup: (requestId: string) => request<{ status: 'active'; profilePublished: boolean; handle: string }>('/api/creator/profile', 'POST', { action: 'complete', requestId }),
 publishProfile: (input: CreatorProfileInput, requestId: string) => request<{ status: 'active'; profilePublished: true; handle: string }>('/api/creator/profile', 'POST', { action: 'publish', ...input, requestId }),
 confirm: (profile: Profile, requestId: string) => request<{ status: 'active' }>('/api/creator/profile', 'POST', { profile, confirmed: true, requestId }),
 handles: (handles: CreatorProgress['handles']) => request<{ saved: true }>('/api/creator/handles', 'POST', { handles }),
 scan: (jobId?: string) => request<{ jobId: string }>('/api/creator/scan', 'POST', { jobId: jobId ?? null }),
 list: (after?: string) => request<{ items: GuideDraft[]; nextCursor: string | null }>('/api/creator/guides' + (after ? '?after=' + encodeURIComponent(after) : '')),
 get: (id: string, actorId?: string) => request<GuideDraft>('/api/creator/guides/' + encodeURIComponent(id), 'GET', undefined, undefined, actorId),
 walkSupport: (actorId?: string) => request<{walkSupport: WalkSupport}>('/api/creator/guides?capabilities=walk', 'GET', undefined, undefined, actorId),
 destinations: () => request<{ destinations: DestinationOption[] }>('/api/creator/destinations'),
 save: (id: string, expectedRevision: number, requestId: string, payload: DraftPayload, actorId?: string) => request<GuideDraft>('/api/creator/guides/' + encodeURIComponent(id), 'PUT', { expectedRevision, requestId, payload }, undefined, actorId),
 publish: (id: string, expectedRevision: number, requestId: string, actorId?: string, previousVersion?: number) => request<{ draft: GuideDraft; snapshot: GuideSnapshot }>('/api/creator/guides/' + encodeURIComponent(id) + '/publish', 'POST', { expectedRevision, requestId, previousVersion }, undefined, actorId),
 unpublish: (id: string, expectedRevision: number, requestId: string, actorId?: string) => request<{ draft: GuideDraft; publishedVersion: number; changed: boolean }>('/api/creator/guides/' + encodeURIComponent(id) + '/unpublish', 'POST', { expectedRevision, requestId }, undefined, actorId),
 discard: (id: string, expectedRevision: number, requestId: string, actorId?: string) => request<{ discarded: true; id: string }>('/api/creator/guides/' + encodeURIComponent(id) + '/discard', 'POST', { expectedRevision, requestId }, undefined, actorId),
 withdraw: (id: string, actorId?: string) => request<{ withdrawn: true }>('/api/creator/guides/' + encodeURIComponent(id) + '/withdraw', 'POST', {}, undefined, actorId),
 price: (id: string) => request<{ guideId: string; priceMinor: number | null; currency: string; paymentsEnabled: boolean; minMinor: number; maxMinor: number }>('/api/creator/guides/' + encodeURIComponent(id) + '/price'),
 setPrice: (id: string, priceMinor: number | null) => request<{ guideId: string; priceMinor: number | null; currency: string }>('/api/creator/guides/' + encodeURIComponent(id) + '/price', 'PUT', { priceMinor }),
};
