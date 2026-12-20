"use client";
import type { StarterCoverageRoute } from '../../lib/studio/starter-coverage';
import { isPublicEntryPath } from "../integration/public-entry-registry";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import * as m from "./model";
import { AppContext, Chip, Empty, Icon, Modal, useApp } from "./ui";
import type { TripIntentMode } from "./ui";
import { HomePage, ExplorePage, AdventurePage, TripsPage } from "./explore";
import { ConnectedHome } from './ConnectedHome';
import { PicksWordmark } from './PicksHero';
import { AccountMenu } from './AccountMenu';
import { AccountCenter } from './AccountCenter';
import {isStudioRoute} from '../../lib/studio/navigation';
import {retainGuestQuestionForRoute} from '../../lib/studio/guest-draft';
import {consumeProposalHandoff,readConsumedProposalHandoff,retainProposalHandoffForRoute} from '../../lib/agent-connect/proposal-handoff';
import {guestTripFromProposal} from '../../lib/agent-connect/proposal-review';
import {plannerTimezone} from '../../lib/studio/planner-timezone';
import { TripWorkspace } from './TripWorkspace';
import { GuideWorkspace,BookmarkWorkspace } from './GuideWorkspace';
import { AccountSignOut } from './AccountSignOut';
import { LegacyCapabilityGate } from './LegacyCapabilityGate';
import { gatedLegacyRoute } from './routes';
import type { Actor } from '../../lib/auth/actor';
import type{PrivateMerchantEntry}from '../../lib/merchants/private-entry';
import type{PrivateCreatorMissionEntry}from '../../lib/creators/private-mission-entry';
import type { CapabilityMode } from '../../lib/contracts/capabilities';
import type {PublicGuide} from '../../lib/seo/public-guide';
import type {PublicCreator} from '../../lib/seo/public-creator';
import {PublicCreatorContent} from '../../lib/seo/PublicCreatorContent';
import type {PublicArticle} from '../../lib/seo/public-article';
import {PublicArticleContent} from '../../lib/seo/PublicArticleContent';
import {InboxWorkspace,SupportWorkspace} from './InboxWorkspace';
import {ReportWorkspace} from './ReportWorkspace';
import {MonitoringWorkspace} from './MonitoringWorkspace';
import {ContentReadiness} from './ContentReadiness';
import {OpsContentHygiene} from './OpsContentHygiene';
import {OpsSystemHealth} from './OpsSystemHealth';
import {LaunchDecision} from './LaunchDecision';
import {AccountLanguageHint} from '../auth/AccountLanguageHint';
import {DataRights} from './DataRights';
import {MyBookingRequests} from './MyBookingRequests';
import {AssistantWorkspace} from './AssistantWorkspace';
import {PrivacyQueue} from './PrivacyQueue';
import {DeviceAcceptance} from './DeviceAcceptance';
import {TelemetryConsent} from './TelemetryConsent';
import {useDraftNavigation} from './UnsavedDraftGuard';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';
function RoleWorkspaceLoading() {
  const {t} = useApp();
  return <div className="os-loading" role="status">{t('Loading workspace…', '正在載入工作區…')}</div>;
}
const PilotWorkspace = dynamic(() => import('./pilot/PilotWorkspace').then(mod => mod.PilotWorkspace));
const ConnectedOpsWorkspace = dynamic(
  () => import('./OpsWorkspace').then(mod => mod.OpsWorkspace),
  {loading: RoleWorkspaceLoading},
);
const RealMerchantWorkspace = dynamic(
  () => import('./MerchantWorkspace').then(mod => mod.MerchantWorkspace),
  {loading: RoleWorkspaceLoading},
);
const MerchantInvitationRecipient = dynamic(
  () => import('./MerchantInvitationRecipient').then(mod => mod.MerchantInvitationRecipient),
  {loading: RoleWorkspaceLoading},
);
const AgentPage = dynamic(
  () => import('../agent/AgentPage').then(mod => mod.AgentPage),
  {loading: RoleWorkspaceLoading},
);
const FinanceWorkspace = dynamic(
  () => import('./FinanceWorkspace').then(mod => mod.FinanceWorkspace),
  {loading: RoleWorkspaceLoading},
);
const CreatorWorkspace = dynamic(
  () => import('./CreatorWorkspace').then(mod => mod.CreatorWorkspace),
  {loading: RoleWorkspaceLoading},
);
const StudioPlanner = dynamic(() => import('../workroom/ConversationHome').then(mod => mod.ConversationHome), {loading: RoleWorkspaceLoading});
const StudioTaskStarter = dynamic(() => import('../workroom/TaskStarter').then(mod => mod.TaskStarter), {loading: RoleWorkspaceLoading});
const ProposalTripHandoff = dynamic(() => import('../workroom/TripDraftHandoff').then(mod => mod.TripDraftHandoff), {loading: RoleWorkspaceLoading});
const WorkroomShell = dynamic(() => import('../workroom/WorkroomShell').then(mod => mod.WorkroomShell), {loading: RoleWorkspaceLoading});
const SpacesApp = dynamic(() => import('../workroom/SpacesApp').then(mod => mod.SpacesApp), {loading: RoleWorkspaceLoading});
const CreatorMissionsWorkspace = dynamic(() => import('./CreatorMissionsWorkspace').then(mod => mod.CreatorMissionsWorkspace), {loading: RoleWorkspaceLoading});
const CreatorEarningsWorkspace = dynamic(() => import('./CreatorEarningsWorkspace').then(mod => mod.CreatorEarningsWorkspace), {loading: RoleWorkspaceLoading});
const CreatorSessionsWorkspace = dynamic(() => import('./CreatorSessionsWorkspace').then(mod => mod.CreatorSessionsWorkspace), {loading: RoleWorkspaceLoading});
const CreatorLadderWorkspace = dynamic(() => import('./CreatorLadderWorkspace').then(mod => mod.CreatorLadderWorkspace), {loading: RoleWorkspaceLoading});
const GatedCapabilityWorkspace = dynamic(() => import('./GatedCapabilityWorkspace').then(mod => mod.GatedCapabilityWorkspace), {loading: RoleWorkspaceLoading});
const OpsInviteAcceptance = dynamic(() => import('./OpsInviteAcceptance').then(mod => mod.OpsInviteAcceptance), {loading: RoleWorkspaceLoading});
const MerchantOnboarding = dynamic(() => import('./MerchantOnboarding').then(mod => mod.MerchantOnboarding), {loading: RoleWorkspaceLoading});
const MerchantProfile = dynamic(() => import('./MerchantProfile').then(mod => mod.MerchantProfile), {loading: RoleWorkspaceLoading});
const MerchantApplicationReviewPage = dynamic(() => import('./MerchantApplicationReview').then(mod => mod.MerchantApplicationReviewPage), {loading: RoleWorkspaceLoading});
const TripEditor = dynamic(
  () => import("./editing").then((mod) => mod.TripEditor),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const RecordPage = dynamic(
  () => import("./editing").then((mod) => mod.RecordPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const StudioPage = dynamic(
  () => import("./editing").then((mod) => mod.StudioPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const CreatorToday = dynamic(
  () => import("./connected").then((mod) => mod.CreatorToday),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const MerchantWorkspace = dynamic(
  () => import("./connected").then((mod) => mod.MerchantWorkspace),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const OfferPage = dynamic(
  () => import("./connected").then((mod) => mod.OfferPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const ConnectedOpportunities = dynamic(
  () => import("./connected").then((mod) => mod.ConnectedOpportunities),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const ConnectedOutcomes = dynamic(
  () => import("./connected").then((mod) => mod.ConnectedOutcomes),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const OpsEligibility = dynamic(
  () => import("./connected").then((mod) => mod.OpsEligibility),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const CreatorShell = dynamic(
  () => import("./connected").then((mod) => mod.CreatorShell),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const CanonicalContent = dynamic(
  () => import("./connected").then((mod) => mod.CanonicalContent),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const BookingsPage = dynamic(
  () => import("./commerce").then((mod) => mod.BookingsPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const EarningsPage = dynamic(
  () => import("./commerce").then((mod) => mod.EarningsPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const OpportunitiesPage = dynamic(
  () => import("./commerce").then((mod) => mod.OpportunitiesPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const OperationsPage = dynamic(
  () => import("./commerce").then((mod) => mod.OperationsPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const AccountPage = dynamic(
  () => import("./commerce").then((mod) => mod.AccountPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const CreatorPage = dynamic(
  () => import("./commerce").then((mod) => mod.CreatorPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const SupportPage = dynamic(
  () => import("./commerce").then((mod) => mod.SupportPage),
  {
    loading: () => (
      <div className="os-loading" role="status">
        Loading…
      </div>
    ),
  },
);
const CatalogPanel = dynamic(() =>
  import("../integration/CatalogPanel").then((m) => m.CatalogPanel),
);
const WorkspacePanel = dynamic(() =>
  import("../integration/WorkspacePanel").then((m) => m.WorkspacePanel),
);
const PublicInformation = dynamic(() =>
  import("../integration/PublicInformation").then((m) => m.PublicInformation),
);
export function Workbench({
  locale,
  path,
  mode = 'demo',
  actor = null,
  publicGuide = null,
  publicCreator = null,
  publicArticle = null,
  publicEntryContent,
  initialCatalog,
  publicEntryLanguages,
  studioTripIntent = null,
  studioTripIntentActorId = null,
  starterTrip,
  starterPresentationLocale,
  journeyFlowEnabled = false,
  tripGuideMatchingEnabled = false,
  tripIntentMode,
  tripHeading = null,
  merchantEntry = null,
  creatorMissionEntry = null,
  starterShelf,
  starterCoverage,
  features={media:false,sharing:false},
}: {
  locale: m.Locale;
  path: string;
  mode?:CapabilityMode;
  actor?:Actor|null;
  publicGuide?:PublicGuide|null;
  publicCreator?:PublicCreator|null;
  publicArticle?:PublicArticle|null;
  publicEntryContent?:ReactNode;
  initialCatalog?:import('../../lib/catalog').CatalogResult;
  publicEntryLanguages?:ReactNode;
  studioTripIntent?:import('../../lib/journey-flow/studio-context').StudioTripIntent|null;
  studioTripIntentActorId?:string|null;
  starterTrip?:import('../../lib/studio/starter-trip').StarterTripResult;
  starterPresentationLocale?:'ja';
  journeyFlowEnabled?:boolean;
  tripGuideMatchingEnabled?:boolean;
  tripIntentMode?:TripIntentMode;
  tripHeading?:import('../../lib/trips/private-heading').PrivateTripHeading|null;
  merchantEntry?:PrivateMerchantEntry|null;
  creatorMissionEntry?:PrivateCreatorMissionEntry|null;
  starterShelf?:ReactNode;
  starterCoverage?: readonly StarterCoverageRoute[];
  features?:{media:boolean;sharing:boolean;demo?:boolean;shareRecovery?:boolean;catalog?:boolean;trips?:boolean;creator?:boolean;ops?:boolean;pilot?:boolean;pilotInterest?:boolean;merchant?:boolean;walkNotes?:boolean;notifications?:boolean;agent?:boolean;telemetry?:boolean;fieldMetrics?:boolean;conversation?:boolean;creatorBriefHandoff?:boolean};
}) {
  const requestNavigation = useDraftNavigation(), router = useRouter(),
    query = useSearchParams(),
    merchantSection=['post','missions','creators','offers','redeem','insights','profile','experiences','bookings','budget'].includes(query.get('section')??'')?query.get('section'):null,
    [store, setStore] = useState<m.Store>(m.blank),
    [ready, setReady] = useState(false),
    [notice, setNotice] = useState<{ message: string; error: boolean } | null>(
      null,
    ),
    [modal, setModal] = useState<{ title: string; body: ReactNode } | null>(
      null,
    ),
    [storageError, setStorageError] = useState(false),
    [invalidatedActor, setInvalidatedActor] = useState<Actor|null>(null);
  // Retain invalidation before a deferred private workspace mounts. Only a new
  // server-verified actor prop can restore that workspace's account scope.
  const workspaceActor = invalidatedActor === actor ? null : actor;
  const shelfRoute = path === 'studio' || path === 'studio/guides';
  function checkCreatorSession(session: Actor | null) {
    if (!workspaceActor || (session?.id === workspaceActor.id && session.roles.includes('creator'))) return;
    setInvalidatedActor(workspaceActor);
    router.refresh();
  }
  const scopedStudioTripIntent = studioTripIntentActorId === null
    ? studioTripIntent
    : workspaceActor?.id === studioTripIntentActorId ? studioTripIntent : null;
  useEffect(()=>retainGuestQuestionForRoute(path,workspaceActor?.id??null),[path,workspaceActor?.id]);
  useEffect(()=>retainProposalHandoffForRoute(path,workspaceActor?.id??null),[path,workspaceActor?.id]);
  const proposalScope={actorId:workspaceActor?.id??null,kind:'trip' as const};
  const [proposalReview,setProposalReview]=useState(()=>path==='workroom/plan'?consumeProposalHandoff(proposalScope)??readConsumedProposalHandoff(proposalScope):null);
  const [proposalDraft,setProposalDraft]=useState(()=>proposalReview?guestTripFromProposal(proposalReview.draft,proposalReview.associations,{id:crypto.randomUUID(),ownerId:'guest-'+crypto.randomUUID()},locale==='zh-HK'?'zh-HK':'en',plannerTimezone('',typeof Intl==='undefined'?'UTC':Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC')):null);
  const [proposalMissing,setProposalMissing]=useState(false);
  const [studioOverride,setStudioOverride]=useState(false);
  useEffect(()=>{
    if(path!=='workroom/plan'){setProposalReview(null);setProposalDraft(null);setProposalMissing(false);setStudioOverride(false);return;}
    const scope={actorId:workspaceActor?.id??null,kind:'trip' as const};
    const review=consumeProposalHandoff(scope)??readConsumedProposalHandoff(scope);
    if(review){
      setProposalReview(review);
      setProposalDraft(current=>current??guestTripFromProposal(review.draft,review.associations,{id:crypto.randomUUID(),ownerId:'guest-'+crypto.randomUUID()},locale==='zh-HK'?'zh-HK':'en',plannerTimezone('',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC')));
      setProposalMissing(false);
      return;
    }
    setProposalReview(null);
    setProposalDraft(null);
    const navigation=typeof performance==='undefined'?undefined:performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined;
    setProposalMissing(!studioOverride&&navigation?.type==='reload'&&!query.toString()&&!starterTrip);
  },[path,workspaceActor?.id,locale,query,starterTrip,studioOverride]);
  useEffect(() => subscribeAccountInvalidation(next => {
    if (actor && next !== actor.id) setInvalidatedActor(actor);
  }), [actor]);
  const t = (en: string, zh: string) => (locale === "en" ? en : zh),
    href = (p: string) => `/${locale}${mode === 'demo' ? '/demo' : ''}${p ? "/" + p.replace(/^\//, "") : ""}`;
  const refresh = () => {
    try {
      setStore(m.read());
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
    setReady(true);
  };
  useEffect(() => {
    if (mode !== 'demo') { setReady(true); return; }
    refresh();
    window.addEventListener("kinnso-change", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("kinnso-change", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [locale,mode]);
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const notify = (message: string, error = false) =>
    setNotice({ message, error });
  const errorText = (e: unknown) => {
    const code = e instanceof m.AppError ? e.code : "UNKNOWN";
    const messages: Record<string, [string, string]> = {
      CAMPAIGN_INCOMPLETE: [
        "Add a campaign name, audience, brief, terms, positive budget and a future validity date.",
        "請填寫活動名稱、對象、簡介、條款、正數預算及未來有效日期。",
      ],
      CONTRACT_UNAVAILABLE: [
        "No eligible agreement matches this action. Nothing was approved.",
        "未有合資格協議配對此操作，未有批准。",
      ],
      CODE_INVALID: [
        "Code not recognised. Nothing was redeemed.",
        "無法識別代碼，未有核銷。",
      ],
      CODE_EXPIRED: [
        "This code has expired. No redemption was created.",
        "代碼已過期，未建立核銷紀錄。",
      ],
      CODE_FOREIGN: [
        "This code belongs to another merchant.",
        "此代碼屬於另一商戶。",
      ],
      CODE_USED: [
        "Already redeemed. Check the original result; do not create another.",
        "已核銷，請核對原有結果，不會重複建立。",
      ],
      REDEMPTION_UNCERTAIN: [
        "The result is uncertain. Check the existing attempt before retrying.",
        "結果未明，重試前請核對現有操作。",
      ],
      EVIDENCE_REQUIRED: [
        "Confirm the qualifying spend and add a verification note.",
        "請確認合資格消費及填寫核實筆記。",
      ],
      REASON_REQUIRED: [
        "Add a specific review reason before continuing.",
        "請先填寫具體審閱原因。",
      ],
      INVITE_QUOTA: [
        "The demo campaign quota of three participants is reached.",
        "已達每個示範活動三位參與者配額。",
      ],
      CAMPAIGN_NOT_ACTIVE: [
        "Activate the demo campaign before inviting.",
        "請先啟用示範活動，再邀請。",
      ],
      STATE_CONFLICT: [
        "This work has changed. Reload its current state before continuing.",
        "工作狀態已變更，請重新載入目前狀態。",
      ],
      OFFER_UNAVAILABLE: [
        "This offer is unavailable or paused.",
        "此優惠尚未提供或已暫停。",
      ],
      OFFER_FULL: [
        "This offer has reached its claim limit.",
        "此優惠已達領取上限。",
      ],
      NETWORK_ERROR: [
        "Connection interrupted. Your input is kept; try again.",
        "連線中斷，輸入已保留，請重試。",
      ],
      REVISION_CONFLICT: [
        "This trip changed. Your edits are kept. Reload the saved version or compare again.",
        "行程已有變更，你的修改仍保留。請重新載入已保存版本或重新比較。",
      ],
      QUOTA_EXCEEDED: [
        "Organising is unavailable right now. You can keep editing manually.",
        "暫時未能整理，你仍可手動記錄及編輯。",
      ],
      APPROVAL_EXPIRED: [
        "This proposal expired. Generate a new comparison.",
        "此建議已過期，請重新產生比較。",
      ],
      CONTRACT_ERROR: [
        "Unexpected data received. No change was accepted.",
        "資料格式不符，未有接受任何修改。",
      ],
      STORAGE_ERROR: [
        "This device could not save your data. Export a copy and free up browser storage.",
        "此裝置未能保存資料，請先匯出副本及騰出瀏覽器空間。",
      ],
      FORBIDDEN: [
        "This account cannot perform this action.",
        "此帳戶沒有執行此操作的權限。",
      ],
      SOURCE_UNAVAILABLE: [
        "This route is no longer available to use.",
        "此路線目前未能套用。",
      ],
      PUBLICATION_INCOMPLETE: [
        "Add a title, destination and at least one selected public stop.",
        "請補上標題、目的地及至少一個已選公開站點。",
      ],
      ALREADY_RESERVED: [
        "This balance is already in a payout request.",
        "這筆餘額已列入款項申請。",
      ],
      SIGN_IN_REQUIRED: [
        "Open a demo account to continue.",
        "請先進入示範帳戶。",
      ],
      IDEMPOTENCY_CONFLICT: [
        "The request changed. Please start a new action.",
        "操作內容已有改變，請開始新的操作。",
      ],
      APPROVAL_INVALID: [
        "This proposal was already applied or cancelled.",
        "此建議已套用或取消。",
      ],
      UPLOAD_FAILED: [
        "This photo could not be processed. Other photos are kept.",
        "此照片未能處理，其他照片仍保留。",
      ],
      NO_MATERIAL: [
        "Add a note or photo before organising.",
        "請先加入筆記或照片。",
      ],
    };
    const msg = messages[code] || [
      "This action could not be completed. Your input is kept.",
      "未能完成此操作，你的輸入仍保留。",
    ];
    return t(msg[0], msg[1]);
  };
  function run<T>(fn: () => T, message?: string): T | undefined {
    try {
      const result = fn();
      refresh();
      if (message) notify(message);
      return result;
    } catch (e) {
      notify(errorText(e), true);
      return undefined;
    }
  }
  const open = (title: string, body: ReactNode) => setModal({ title, body }),
    close = () => setModal(null);
  const auth = (then?: () => void) => {
    if(mode !== 'demo') { requestNavigation(`/${locale}/sign-in?next=${encodeURIComponent(href(path))}`); return; }
    try {
      if (m.read().session) {
        then?.();
        return;
      }
    } catch {}
    open(
      t("Your next trip starts here", "開始你的下一趟旅程"),
      <div className="k-modal-body">
        <div className="k-empty-icon">
          <Icon name="user" size={30} />
        </div>
        <p>
          {t(
            "Use an isolated demo account to save and edit trips on this browser. This does not sign you in to your Kinnso account.",
            "透過獨立示範帳戶，在此瀏覽器保存及編輯行程。這不會登入你的正式 Kinnso 帳戶。",
          )}
        </p>
        <button
          className="k-btn primary wide"
          onClick={() => {
            if (run(() => m.session("owner"))) {
              close();
              then?.();
            }
          }}
        >
          {t("Enter demo account", "進入示範帳戶")}
          <Icon name="arrow" />
        </button>
      </div>,
    );
  };
  useEffect(() => {
    if(mode !== 'demo') return;
    const ctx = (
      document as Document & {
        modelContext?: {
          registerTool: (
            tool: unknown,
            options: { signal: AbortSignal },
          ) => Promise<void>;
        };
      }
    ).modelContext;
    if (!ctx) return;
    const ac = new AbortController();
    void Promise.resolve(
      ctx.registerTool(
        {
          name: "search_adventures",
          title: "Search travel routes",
          description:
            "Navigate to Explore with a destination query. Searches demo public routes only.",
          inputSchema: {
            type: "object",
            properties: { query: { type: "string", maxLength: 160 } },
            required: ["query"],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: true },
          execute: async (input: unknown) => {
            if (
              !input ||
              typeof input !== "object" ||
              typeof (input as { query: unknown }).query !== "string"
            )
              throw new Error("Expected query string");
            const q = (input as { query: string }).query;
            if (q.length > 160) throw new Error("Query too long");
            const route = href("explore") + "?q=" + encodeURIComponent(q);
            requestNavigation(route);
            return { mode: "demo", query: q, route };
          },
        },
        { signal: ac.signal },
      ),
    ).catch(() => {});
    return () => ac.abort();
  }, [locale,mode]);
  let content: ReactNode;
  if (path === "library") content = <CatalogPanel demoEnabled={mode === "demo"} />;
  else if (path === "workspace" || path === "admin")
    content = <WorkspacePanel mode={mode} features={features} />;
  else if (!path) content = <HomePage />;
  else if (
    path === "explore" ||
    path === "destinations" ||
    path.startsWith("destinations/")
  )
    content = (
      <ExplorePage
        destination={
          path.startsWith("destinations/") ? path.split("/")[1] : undefined
        }
      />
    );
  else if (path.startsWith("g/") || path.startsWith("collections/"))
    content = <AdventurePage slug={path.split("/")[1]} />;
  else if (
    [
      "trips",
      "saved",
      "bookmarks",
      "trip-planner",
      "agent",
      "studio/copilot",
    ].includes(path)
  )
    content = (
      <TripsPage
        saved={["saved", "bookmarks"].includes(path)}
        planner={["trip-planner", "agent", "studio/copilot"].includes(path)}
      />
    );
  else if (path === "record" || path === "studio/adventures/new")
    content = <RecordPage />;
  else if (
    path.startsWith("trips/") ||
    /^studio\/adventures\/.+\/edit$/.test(path)
  )
    content = (
      <TripEditor
        id={path.startsWith("trips/") ? path.split("/")[1] : path.split("/")[2]}
      />
    );
  else if (path === "studio") content = <CreatorToday />;
  else if (["studio/adventures", "studio/guides"].includes(path))
    content = <StudioPage />;
  else if (["studio/earnings", "for-creators/earnings"].includes(path))
    content = <EarningsPage />;
  else if (
    [
      "studio/missions",
      "studio/offers",
      "studio/receipts",
      "missions",
      "receipts",
    ].includes(path)
  )
    content = <OpportunitiesPage initial={path.split("/").at(-1)} />;
  else if (
    path === "bookings" ||
    path === "ticket-wallet" ||
    path.startsWith("bookings/")
  )
    content = <BookingsPage />;
  else if (
    ["articles", "sessions", "merchants"].includes(path) ||
    /^(articles|sessions|m)\//.test(path)
  )
    content = <CanonicalContent path={path} />;
  else if (
    path === "for-business" ||
    path.startsWith("merchants/dashboard") ||
    path === "merchant" ||
    path === "merchant/missions" ||
    path === "merchant/redemption"
  )
    content = <MerchantWorkspace path={path} />;
  else if (path === "offers/demo-offer-hk") content = <OfferPage />;
  else if (path === "studio/opportunities")
    content = <ConnectedOpportunities />;
  else if (path === "studio/outcomes") content = <ConnectedOutcomes />;
  else if (gatedLegacyRoute(path))
    content = <LegacyCapabilityGate kind={gatedLegacyRoute(path)!} locale={locale} />;
  else if (path.startsWith("ops"))
    content = (
      <>
        <OperationsPage kind="ops" />
        <div className="k-page">
          <OpsEligibility />
        </div>
      </>
    );
  else if (["me", "settings", "demo-lab"].includes(path))
    content = <AccountPage lab={path === "demo-lab"} />;
  else if (
    path === "creators" ||
    path.startsWith("c/") ||
    path.startsWith("creators/")
  )
    content = <CreatorPage creator={path.split("/")[1]} />;
  else content = <SupportPage path={path} />;
  if (
    path.startsWith("studio") &&
    !path.endsWith("/edit") &&
    path !== "studio/copilot"
  )
    content = <CreatorShell path={path}>{content}</CreatorShell>;
  if(mode !== 'demo') {
    if(!path) content=<ConnectedHome actor={workspaceActor}/>;
    else if(path==='workroom/plan'&&proposalReview&&proposalDraft) content=<ProposalTripHandoff actorId={workspaceActor?.id??null} initialNote="" proposalDraft={proposalDraft}/>;
    else if(path==='workroom/plan'&&proposalMissing) content=<ProposalTripHandoff actorId={workspaceActor?.id??null} initialNote="" proposalMissing onOpenStudio={()=>setStudioOverride(true)}/>;
    else if(path==='workroom/plan') content=<StudioPlanner actorId={workspaceActor?.id??null} tripIntent={scopedStudioTripIntent} tripIntentActorId={studioTripIntentActorId} journeyFlowEnabled={journeyFlowEnabled} starterTripContent={starterTrip&&<StudioTaskStarter templateId="T1" actorId={workspaceActor?.id??null} starterTrip={starterTrip} starterPresentationLocale={starterPresentationLocale}/>}/>;
    else if(isStudioRoute(path))content=<WorkroomShell key={workspaceActor?.id??'guest'} path={path} actorId={workspaceActor?.id??null} roles={workspaceActor?.roles??[]} enabled={features.conversation===true} handoffEnabled={features.creatorBriefHandoff===true&&features.creator===true}/>;
    else if(['library','explore','destinations'].includes(path)||path.startsWith('destinations/'))content=<CatalogPanel initialCatalog={initialCatalog}/>;
    else if(path.startsWith('g/'))content=<GuideWorkspace id={path.split('/')[1]} actorId={actor?.id??null} initialGuide={publicGuide}/>;
    else if(path.startsWith('c/')&&publicCreator)content=<PublicCreatorContent creator={publicCreator} locale={locale}/>;
    else if(path.startsWith('articles/')&&publicArticle)content=<PublicArticleContent article={publicArticle} locale={locale}/>;
    else if(['saved','bookmarks'].includes(path))content=<BookmarkWorkspace key={workspaceActor?.id??'guest'} actorId={workspaceActor?.id??null}/>;
    else if(path==='spaces'||path.startsWith('spaces/'))content=<SpacesApp key={workspaceActor?.id??'guest'} path={path} actorId={workspaceActor?.id??null} enabled={features.conversation===true}/>;
    else if(path==='trips'||path.startsWith('trips/')||path==='record'||path==='trip-planner')content=<TripWorkspace id={path.startsWith('trips/')?path.split('/')[1]:undefined} actorId={actor?.id??null} initialHeading={tripHeading} mediaEnabled={features.media} sharingEnabled={features.sharing} shareRecoveryEnabled={features.shareRecovery}/>;
    else if(path==='studio'||path==='studio/guides'||path==='studio/adventures'||path==='studio/guides/new'||path==='studio/adventures/new'||/^studio\/(guides|adventures)\/[0-9a-f-]{36}\/edit$/.test(path))content=<CreatorWorkspace path={path} actorId={workspaceActor?.id??null} enabled={features.creator===true}
      key={shelfRoute ? workspaceActor?.id ?? 'guest' : undefined}
      starterCoverage={workspaceActor?.roles.includes('creator') ? starterCoverage : undefined}
      starterShelf={shelfRoute && workspaceActor?.roles.includes('creator') ? starterShelf : undefined}
      starterQuery={path==='studio/guides/new' && query.has('starter') ? query.toString() : undefined}/>;
    else if(path==='studio/missions'||path.startsWith('studio/missions/')||path==='studio/opportunities'||path==='studio/outcomes')content=<CreatorMissionsWorkspace key={`${workspaceActor?.id}:${path}`} initialSnapshot={creatorMissionEntry?.actorId===workspaceActor?.id?creatorMissionEntry:null} path={path} actorId={workspaceActor?.id??null} enabled={features.creator===true}/>;
    else if(path==='studio/earnings')content=<CreatorEarningsWorkspace key={workspaceActor?.id} actorId={workspaceActor?.id??null} enabled={features.creator===true}/>;
    else if(path==='studio/sessions'||path==='studio/sessions/new'||/^studio\/sessions\/[0-9a-f-]{36}\/edit$/.test(path))content=<CreatorSessionsWorkspace key={workspaceActor?.id+':'+path} path={path} actorId={workspaceActor?.id??null} enabled={features.creator===true}/>;
    else if(path==='studio/tier'||path==='studio/perks')content=<CreatorLadderWorkspace key={workspaceActor?.id+':'+path} path={path} actorId={workspaceActor?.id??null} enabled={features.creator===true}/>;
    else if(path==='studio/offers'&&features.creator===true)content=<GatedCapabilityWorkspace actorId={workspaceActor?.id??null} kind="creator-offers"/>;
    else if(path==='studio/scan')content=<GatedCapabilityWorkspace actorId={workspaceActor?.id??null} kind="creator-scan"/>;
    else if(path==='agent'||path==='studio/copilot')content=<AgentPage actorId={workspaceActor?.id??null} roles={workspaceActor?.roles??[]} enabled={features.agent===true}/>;
    else if(path==='inbox'||path==='studio/inbox')content=<InboxWorkspace actorId={actor?.id??null} enabled={features.notifications===true}/>;
    else if(path==='reports'||path==='ops/reports')content=<ReportWorkspace actorId={actor?.id??null} enabled={path==='reports'?features.notifications===true:features.ops===true} opsMode={path==='ops/reports'}/>;
    else if(path==='support'||path==='ops/support')content=<SupportWorkspace actorId={actor?.id??null} enabled={features.notifications===true} opsMode={path==='ops/support'}/>;
    else if(path==='me'||path==='settings')content=<AccountCenter actor={workspaceActor} pilotInterestEnabled={features.pilotInterest===true}/>;
    else if(path==='account/data')content=<DataRights actor={workspaceActor}/>;
    else if(path==='requests')content=<MyBookingRequests key={workspaceActor?.id??'guest'} actorId={workspaceActor?.id??null}/>;
    else if(path==='assistant')content=<AssistantWorkspace actorId={actor?.id??null}/>;
    else if(path==='ops/readiness')content=<><LaunchDecision/><OpsSystemHealth/><ContentReadiness/><OpsContentHygiene/><DeviceAcceptance/><PrivacyQueue/></>;
    else if(path==='ops/monitoring')content=<MonitoringWorkspace actorId={actor?.id??null} enabled={features.ops===true}/>;
    else if(path==='ops/merchants')content=<MerchantApplicationReviewPage key={workspaceActor?.id} actorId={workspaceActor?.id??null} enabled={features.ops===true}/>;
    else if(path==='ops/settlements')content=<GatedCapabilityWorkspace actorId={workspaceActor?.id??null} kind="operations-settlements"/>;
    else if(path==='ops/accept-invite')content=<OpsInviteAcceptance actorId={workspaceActor?.id??null} enabled={features.ops===true}/>;
    else if(path==='ops/reconciliation'||path==='merchant/reconciliation')content=<FinanceWorkspace actorId={workspaceActor?.id??null} enabled={path==='ops/reconciliation'?features.ops===true:features.merchant===true} opsMode={path==='ops/reconciliation'}/>;
    else if(path==='pilot')content=<PilotWorkspace actorId={workspaceActor?.id??null} enabled={features.pilot===true}/>;
    else if(path==='ops'||path.startsWith('ops/'))content=<ConnectedOpsWorkspace actorId={workspaceActor?.id??null} enabled={features.ops===true} pilotEnabled={path==='ops'&&features.pilot===true} allowPilotView={path==='ops'} pilotInterestEnabled={path==='ops'&&features.pilotInterest===true}/>;
    else if(path==='merchant/invitation')content=<MerchantInvitationRecipient actorId={workspaceActor?.id??null} enabled={features.merchant===true}/>;
    else if(path==='merchant'||path.startsWith('merchant/')||path.startsWith('merchants/dashboard'))content=<RealMerchantWorkspace key={workspaceActor?.id+':'+(merchantSection??'')} section={merchantSection} walkNotes={features.walkNotes} initialSnapshot={merchantEntry?.actorId===workspaceActor?.id?merchantEntry:null} actorId={workspaceActor?.id??null} enabled={features.merchant===true} onboarding={<MerchantOnboarding actorId={workspaceActor?.id??null} enabled={features.merchant===true}/>} profile={(merchantId,onLockChange)=><MerchantProfile key={merchantId} actorId={workspaceActor?.id??null} merchantId={merchantId} onLockChange={onLockChange}/>}/>;
    else if(path==='me'||path==='settings')content=<div className="k-page"><h1>{t('Your Kinnso account','你的 Kinnso 帳戶')}</h1>{actor?<><p>{t('Signed in · account data is private','已登入 · 帳戶資料屬私人')}</p><AccountSignOut label={t('Sign out','登出')}/></>:<Link className="k-btn primary" href={`/${locale}/sign-in`}>{t('Sign in','登入')}</Link>}{features.demo && <Link className="k-btn" href={`/${locale}/demo/me`}>{t('Local demo export and recovery','本機示範匯出及復原')}</Link>}</div>;
    else if(gatedLegacyRoute(path))content=<LegacyCapabilityGate kind={gatedLegacyRoute(path)!} locale={locale}/>;
    else if(isPublicEntryPath(path))content=<PublicInformation path={path} creatorEnabled={features.creator===true} merchantEnabled={features.merchant===true} supportEnabled={features.notifications===true}/>;
    else content=<WorkspacePanel mode={mode} features={features}/>;
    if(path.startsWith('studio')&&!path.endsWith('/edit')&&path!=='studio/guides/new'&&path!=='studio/adventures/new')content=<><nav className="k-collab-nav" aria-label={t('Creator workspace navigation','創作者工作區導航')}>{[['studio','Overview','總覽'],['studio/outcomes','My collaborations','我的合作'],['studio/opportunities','Find collaborations','尋找合作'],['studio/guides','Guides','攻略'],['studio/insights','Insights','成效'],['studio/earnings','Earnings records','收益紀錄'],['studio/inbox','Inbox','收件匣']].map(([p,en,zh])=><Link key={p} href={href(p)} aria-current={path===p?'page':undefined}>{t(en,zh)}</Link>)}</nav>{content}</>;
  }
  return (
    <AppContext.Provider
      value={{
        locale,
        t,
        href,
        store,
        ready,
        tripGuideMatchingEnabled,
        tripIntentMode,
        journeyFlowEnabled,
        open,
        close,
        notify,
        refresh,
        run,
        auth,
      }}
    >
      <div className="k-app">
        <a className="k-skip" href="#k-main">
          {t("Skip to content", "跳至內容")}
        </a>
        <header className="k-header">
          <Link href={href("")} className="k-logo" aria-label="Kinnso home">
            <PicksWordmark/>
          </Link>
          <nav aria-label={t("Main navigation", "主導航")}>
            <Link
              className={path === "explore" || path === "" ? "active" : ""}
              href={href("explore")}
            >
              <Icon name="compass" />
              {t("Explore", "探索路線")}
            </Link>
            {mode !== 'demo' && <Link href={href("creators")} className={path === "creators" ? "active" : ""}>
              <Icon name="user" />{t("Creators", "創作者")}
            </Link>}
            <Link
              className={path.startsWith("trips") ? "active" : ""}
              href={href("trips")}
            >
              <Icon name="trip" />
              {t("My trips", "我的行程")}
            </Link>
            <Link
              className={path === "requests" ? "active" : ""}
              href={href("requests")}
            >
              <Icon name="calendar" />
              {t("Requests", "預訂")}
            </Link>
            <Link
              className={path === "record" ? "active" : ""}
              href={href("record")}
            >
              <Icon name="camera" />
              {t("Record", "記錄旅程")}
            </Link>
          </nav>
          <div className="k-header-end">
            <Link
              className="k-language"
              href={`/${locale === "en" ? "zh-HK" : "en"}${mode === "demo" ? "/demo" : ""}${path ? "/" + path : ""}${!['merchant/invitation', 'ops/accept-invite'].includes(path) && query.toString() ? "?" + query.toString() : ""}`}
            >
              <Icon name="globe" size={18} />
              {locale === "en" ? "繁中" : "EN"}
            </Link>
            {mode === 'demo' ? (store.session ? (
              <Link
                className="k-avatar"
                href={href("me")}
                aria-label={t("My account", "我的帳戶")}
              >
                {store.session.name[0]}
              </Link>
            ) : (
              <button className="k-btn compact" onClick={() => auth()}>
                {t("Sign in", "登入")}
              </button>
            )) : <AccountMenu actor={workspaceActor}
              onSessionChecked={shelfRoute && workspaceActor?.roles.includes('creator') ? checkCreatorSession : undefined}/>}
          </div>
        </header>
        {mode === 'demo' && <><div className="k-mode">
          <span>
            {["library", "workspace", "admin"].includes(path)
              ? t("KinnsoOS · connection workspace", "KinnsoOS · 接駁工作區")
              : t(
                  "Demo — sample data, saved on this device",
                  "示範 — 樣本資料，儲存於此裝置",
                )}
          </span>
          <Link href={`/${locale}/demo`}>
            {t("Open explicit demo", "開啟明示示範")}
            <Icon name="chevron" size={13} />
          </Link>
        </div>
        <div className="os-handoff">
          <Link href={href("library")}>
            {t("Published guides", "已發布攻略")}
          </Link>
          <Link href={href("workspace")}>
            {t("Workspaces", "工作區")}
          </Link>
          <span>{t("Travel editing remains device-local in this first version.","首期行程編輯仍儲存於此裝置。")}</span>
        </div></>}
        {storageError && (
          <div className="k-alert error" role="alert">
            {t(
              "Saved data could not be read. Export it in account settings before resetting.",
              "未能讀取已保存資料，重設前請於帳戶設定匯出。",
            )}
            <button onClick={refresh}>{t("Retry", "重試")}</button>
          </div>
        )}
        <main id="k-main" className="k-main" tabIndex={-1}>
          {mode !== 'demo' && <AccountLanguageHint locale={locale} fromLocale={query.get('fromLocale')}/>}
          {mode !== 'demo' && workspaceActor && path === 'trips' && <nav className="k-actions picks-library" aria-label={t('Trip library','行程收藏')}>
            <Link className="k-btn" href={href('bookmarks')}>{t('Saved guides','已收藏攻略')}</Link>
            <Link className="k-btn" href={href('requests')}>{t('Booking requests','預訂申請')}</Link>
            <Link className="k-btn" href={href('requests') + '#experiences'}>{t('Bookings and saved experiences','預訂及已收藏體驗')}</Link>
          </nav>}
          {storageError ? (
            <Empty
              title={t("Saved data needs recovery", "已儲存資料需要復原")}
              body={t(
                "Your stored data has not been replaced. Retry after restoring browser storage access.",
                "原有資料並未被取代。請恢復瀏覽器儲存權限後重試。",
              )}
            >
              <button className="k-btn" onClick={refresh}>
                {t("Retry", "重試")}
              </button>
            </Empty>
          ) : (
            <>{content}{publicEntryContent}</>
          )}
        </main>
        <footer className="k-footer">
          <span>© Kinnso 2026</span>
          <div>
            <Link href={href("help")}>{t("Help", "支援")}</Link>
            <Link href={href("for-creators")}>
              {t("For creators", "創作者")}
            </Link>
            <Link href={href("for-business")}>
              {t("For business", "商戶合作")}
            </Link>
            <Link href={href("legal/privacy")}>{t("Privacy", "私隱")}</Link>
            <Link href={href("credits")}>
              {t("Credits & source", "來源及授權")}
            </Link>
          </div>
          {publicEntryLanguages}
        </footer>
        {mode==='connected'&&!path.startsWith('ops')&&<TelemetryConsent enabled={features.telemetry===true} fieldEnabled={features.fieldMetrics===true} journeyMeasurementEnabled={journeyFlowEnabled}/>}
        <nav
          className="k-bottom-nav"
          aria-label={t("Mobile navigation", "手機導航")}
        >
          {[
            ["explore", "compass", "Explore", "探索"],
            ["trips", "trip", "Trips", "行程"],
            ["requests", "calendar", "Requests", "預訂"],
            ["me", "user", "Account", "帳戶"],
          ].map(([p, icon, en, zh]) => (
            <Link key={p} href={href(p)} className={path === p || (p === 'trips' && path.startsWith('trips')) ? "active" : ""}>
              <Icon name={icon} />
              <span>{t(en, zh)}</span>
            </Link>
          ))}
        </nav>
        {notice && (
          <div
            className={`k-toast ${notice.error ? "error" : ""}`}
            role={notice.error ? "alert" : "status"}
          >
            <Icon name={notice.error ? "info" : "check"} />
            <span>{notice.message}</span>
            <button
              aria-label={t("Dismiss", "關閉提示")}
              onClick={() => setNotice(null)}
            >
              ×
            </button>
          </div>
        )}
        {modal && (
          <Modal title={modal.title} onClose={close}>
            {modal.body}
          </Modal>
        )}
      </div>
    </AppContext.Provider>
  );
}
