/** Response shapes of the staff and admin endpoints, copied from the backend's views. */
import type { Category, ConsentScope, Provider, ReferralStatus, RequestStatus, RequestSummary, Role, Urgency } from './types';

export const ROLES = ['student', 'provider', 'rights_officer', 'admin', 'super_admin'] as const satisfies readonly Role[];
export const SENSITIVITIES = ['low', 'high', 'critical'] as const;

export interface Invite {
  id: string;
  email: string;
  roles: Role[];
  providerId?: string;
  status: string;
  expiresAt: string;
  resentAt?: string;
  createdAt: string;
}

export interface AdminCategory extends Category {
  active: boolean;
}

export type ProviderService = Provider['services'][number] & { active: boolean };
export interface AdminProvider extends Omit<Provider, 'services' | 'verifiedAt'> {
  services: ProviderService[];
  verification: { status: 'pending' | 'verified' | 'rejected'; at?: string; note?: string };
  active: boolean;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
}
export interface AdminProviderPage {
  items: AdminProvider[];
  page: number;
  limit: number;
  total: number;
}

export interface HistoryEntry {
  status: string;
  by: string;
  at: string;
  note?: string;
}
interface Named {
  id: string;
  name: string;
}
export interface TriageRequest extends RequestSummary {
  id: string;
  description: string;
  summary?: string;
  student: { id: string; displayName?: string; email?: string };
  assignedProvider?: Named;
  referrals: { id: string; status: ReferralStatus; provider: Named; fromProvider?: Named; history: HistoryEntry[]; createdAt: string }[];
  history: HistoryEntry[];
  escalatedAt?: string;
  closedAt?: string;
}
export interface CaseNote {
  id: string;
  type: string;
  body: string;
  provider: Named;
  createdAt: string;
}
export interface StaffFile {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  uploadedAt: string;
}
export interface FollowUp {
  id: string;
  type: string;
  audience: string;
  dueAt: string;
  status: string;
  createdBy: 'system' | 'agent' | 'staff';
  outcome?: string;
  note?: string;
}
export interface Approval {
  ref: string;
  category: string;
  urgency: Urgency;
  status: RequestStatus;
  title: string;
  summary: string | null;
  requestedAt: string;
}

/** A case in the list of the service it was sent to. */
export interface CaseSummary {
  id: string;
  status: ReferralStatus;
  request?: { ref: string; category: string; urgency: Urgency };
  sentAt: string;
  updatedAt: string;
}
interface CaseBase {
  id: string;
  status: ReferralStatus;
  fromProvider?: Named;
  sentAt: string;
  history: { status: string; at: string; note?: string }[];
}
/** Without `consent`, the service no longer has the case and sees only its reference. */
export type OpenCase = CaseBase & {
  consent: { scopes: ConsentScope[]; grantedAt: string };
  request: Omit<RequestSummary, 'updatedAt'> & { description: string; student?: { displayName: string; email: string } };
};
export type ProviderCase = OpenCase | (CaseBase & { consent?: undefined; request: { ref: string } });

/** `null`: a small number hidden to protect students. */
export type Count = number | null;
interface Report {
  range: { from: string; to: string };
  minCellSize: number | null;
}
export interface OverviewReport extends Report {
  total: number;
  open: Count;
  closed: Count;
  escalated: Count;
  byStatus: Record<string, Count>;
  byUrgency: Record<string, Count>;
}
export interface CategoryReport extends Report {
  total: number;
  items: { category: string; label: string; total: Count; buckets?: { start: string; count: Count }[] }[];
}
export interface TimesReport extends Report {
  metrics: Record<string, { count: Count; medianMs: number | null; p90Ms: number | null }>;
}
export interface OutcomesReport extends Report {
  total: number;
  byStatus: Record<string, Count>;
  byProvider: { providerId: string; name: string | null; total: Count; byStatus: Record<string, Count> }[];
}
export interface LoadReport {
  items: { providerId: string; name: string | null; acceptingReferrals: boolean | null; listed: boolean; pendingConsent: number; awaitingResponse: number; accepted: number; active: number }[];
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  source: string;
  institution: string;
  language: 'en' | 'fr';
  tags: string[];
  filename: string;
  contentType: string;
  size: number;
  version: number;
  status: 'pending' | 'uploaded' | 'processing' | 'ready' | 'failed';
  published: boolean;
  publishedAt?: string;
  ingestedVersion?: number;
  chunkCount: number;
  embeddingModel?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}
export interface SearchPreview {
  threshold: number;
  embeddingModel: string;
  hits: { documentId: string; title: string; chunkIndex: number; page?: number; heading?: string; published: boolean; score: number; relevant: boolean; text: string }[];
}
export interface GroundedAnswer {
  grounded: boolean;
  answer: string;
  citations: { n: number; documentId: string; title: string; page?: number; heading?: string }[];
}

export const CAPABILITIES = ['chat', 'embedding', 'rerank', 'web_search', 'speech_to_text', 'text_to_speech', 'image_understanding', 'image_generation'] as const;
export type Capability = (typeof CAPABILITIES)[number];
export interface AiTarget {
  provider: string;
  model: string;
  parameters?: Record<string, unknown>;
}
export interface AiModel {
  name: string;
  capabilities: Capability[];
  features: Record<string, unknown>;
  price?: { inputPerMillion?: number; outputPerMillion?: number; perRequest?: number };
}
export interface AiProvider {
  name: string;
  label: string;
  adapter: string;
  builtIn: boolean;
  enabled: boolean;
  allowed: boolean;
  ready: boolean;
  problem?: string;
  baseUrl?: string;
  hasKey: boolean;
  keySource?: string;
  timeoutMs: number;
  maxConcurrency: number;
  requestsPerMinute?: number;
  capabilities: Capability[];
  models: AiModel[];
  health: { status: 'ok' | 'down' | 'rate_limited'; activeCalls: number; lastError?: unknown };
}
export type AiRoute = { capability: Capability } & ({ configured: false } | ({ configured: true; fallbacks: AiTarget[]; source: string; problem?: string } & AiTarget));
export interface AiOverview {
  allowedProviders: string[] | null;
  routes: AiRoute[];
  providers: AiProvider[];
}
export interface AiModelStatus {
  provider: string;
  model: string;
  source: string;
  default: { provider: string; model: string };
  options: { provider: string; model: string; ready: boolean; problem?: string }[];
}
export interface AiUsage {
  since: string;
  days: number;
  estimatedCostUsd: number;
  items: {
    capability: string;
    provider: string;
    model: string;
    requests: number;
    requestsToday: number;
    failures: number;
    fallbacks: number;
    inputTokens: number;
    outputTokens: number;
    averageLatencyMs: number;
    estimatedCostUsd: number | null;
    errors: Record<string, number>;
  }[];
}
export interface EmbeddingStatus {
  active: string;
  chunks: number;
  spaces: { id: string; status: 'active' | 'ready' | 'building' | 'unused'; dimensions?: number; chunks: number; missing: number; searchable: boolean; lastError?: string }[];
}

export interface WhatsAppStatus {
  provider: string;
  enabled: boolean;
  reachable: boolean;
  connected: boolean;
  loggedIn: boolean;
}

export interface AuditEntry {
  id: string;
  at: string;
  action: string;
  outcome: 'success' | 'denied' | 'not_found' | 'failure';
  actorId: string | null;
  actorRoles: string[];
  resourceType?: string;
  resourceId?: string;
  caseRef?: string;
  ip?: string;
  requestId?: string;
  meta?: Record<string, unknown>;
}
