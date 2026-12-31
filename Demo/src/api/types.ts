/** Response shapes, copied from the backend's views. Dates arrive as ISO strings. */

export type Role = 'student' | 'provider' | 'rights_officer' | 'admin' | 'super_admin';

export interface User {
  id: string;
  email: string;
  displayName: string;
  roles: Role[];
  status: 'active' | 'disabled';
  /** The provider a staff member works for. */
  providerId?: string;
  student?: { institution: string; matricule?: string; faculty?: string };
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

export const URGENCIES = ['low', 'medium', 'high', 'critical'] as const;
export type Urgency = (typeof URGENCIES)[number];

export interface Category {
  slug: string;
  label: string;
  description?: string;
  sensitivity: 'low' | 'high' | 'critical';
  defaultUrgency: Urgency;
}

export const PROVIDER_TYPES = ['department', 'rights_person', 'counselling', 'ngo', 'legal', 'health', 'other'] as const;

export interface Provider {
  id: string;
  name: string;
  type: (typeof PROVIDER_TYPES)[number];
  description?: string;
  categories: string[];
  locations: { label: string; city: string; region?: string; address?: string }[];
  contact: { email?: string; phone?: string; whatsapp?: string; website?: string };
  services: {
    id: string;
    name: string;
    description?: string;
    categories: string[];
    eligibility?: string;
    hours?: string;
    howToAccess?: string;
  }[];
  acceptingReferrals: boolean;
  verifiedAt?: string;
}

export interface ProviderPage {
  items: Provider[];
  page: number;
  limit: number;
  total: number;
}

export const REQUEST_STATUSES = [
  'draft',
  'submitted',
  'triaged',
  'referred',
  'in_progress',
  'resolved',
  'closed',
  'withdrawn',
  'escalated_emergency',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export type ReferralStatus =
  | 'pending_consent'
  | 'sent'
  | 'info_requested'
  | 'accepted'
  | 'redirected'
  | 'declined'
  | 'closed'
  | 'cancelled';

export const CONSENT_SCOPES = ['share_summary', 'share_contact', 'share_documents'] as const;
export type ConsentScope = (typeof CONSENT_SCOPES)[number];

export interface RequestSummary {
  ref: string;
  category: string;
  urgency: Urgency;
  status: RequestStatus;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface Referral {
  id: string;
  status: ReferralStatus;
  provider: { id: string; name: string };
  needsConsent: boolean;
  consent?: { id: string; scopes: ConsentScope[]; grantedAt: string; revokedAt?: string };
  createdAt: string;
}

export interface RequestDetail extends RequestSummary {
  description: string;
  history: { status: string; at: string; note?: string }[];
  referrals: Referral[];
}

export interface ReferralMessage {
  id: string;
  from: 'student' | 'provider';
  body: string;
  createdAt: string;
}

export interface Attachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  status: 'pending' | 'ready' | 'rejected';
  rejectedReason?: string;
  createdAt: string;
  readyAt?: string;
}

export interface ProviderSuggestion {
  id: string;
  name: string;
  type: string;
}

export interface Conversation {
  id: string;
  channel: 'web' | 'whatsapp';
  status: 'open' | 'closed';
  title?: string;
  pendingConsent?: { category: string; providers: ProviderSuggestion[] };
  /** References of requests waiting for staff to approve their summary. */
  awaitingStaffReview: string[];
  lastMessageAt: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'student' | 'assistant' | 'staff' | 'system';
  kind: string;
  content: string;
  citations: { n: number; documentId: string; title: string; page?: number; heading?: string }[];
  providers?: ProviderSuggestion[];
  requestRef?: string;
  createdAt: string;
}

export interface Notification {
  id: string;
  type: string;
  ref: string | null;
  title: string;
  body: string;
  priority: Urgency | 'normal';
  read: boolean;
  createdAt: string;
}

export const CHANNELS = ['in_app', 'email', 'sms', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface Preferences {
  language: 'en' | 'fr';
  defaultChannels: Channel[];
  events: Record<string, Channel[]>;
  quietHours: { start: string; end: string; timeZone: string } | null;
  phone: string | null;
}
