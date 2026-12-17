/**
 * SIA Network: the directory of support providers students are referred to
 * (university departments, human-rights resource persons, counselling, NGOs, legal and health services).
 */

export const PROVIDER_TYPES = [
  'department',
  'rights_person',
  'counselling',
  'ngo',
  'legal',
  'health',
  'other',
] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

/** How carefully requests in a category are handled (staff approval, no details in notifications). */
export const SENSITIVITIES = ['low', 'high', 'critical'] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];

export const URGENCIES = ['low', 'medium', 'high', 'critical'] as const;
export type Urgency = (typeof URGENCIES)[number];

/** Only `verified` providers appear in the public directory and receive referrals. */
export const VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export interface Category {
  slug: string;
  label: string;
  description?: string;
  sensitivity: Sensitivity;
  defaultUrgency: Urgency;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProviderLocation {
  /** e.g. "Main campus, Molyko", "Faculty of Science, Block B". */
  label: string;
  city: string;
  region?: string;
  address?: string;
}

export interface ProviderContact {
  email?: string;
  /** E.164, e.g. +237670000000. */
  phone?: string;
  whatsapp?: string;
  website?: string;
}

export interface ProviderService {
  id: string;
  name: string;
  description?: string;
  categories: string[];
  eligibility?: string;
  hours?: string;
  howToAccess?: string;
  active: boolean;
}

export interface Verification {
  status: VerificationStatus;
  /** Id of the admin who verified or rejected. */
  by?: string;
  at?: Date;
  note?: string;
}

export interface Provider {
  id: string;
  name: string;
  type: ProviderType;
  description?: string;
  /** Category slugs this provider handles. */
  categories: string[];
  locations: ProviderLocation[];
  contact: ProviderContact;
  services: ProviderService[];
  verification: Verification;
  /** Set to false by an admin to hide the provider for a while (e.g. closed for the holidays). */
  active: boolean;
  /** Capacity switch staff use when they can't take new referrals. */
  acceptingReferrals: boolean;
  /** Archived providers are hidden everywhere; kept so past referrals still resolve. */
  archivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** What the public directory shows: no verification internals, only active services. */
export interface PublicProvider {
  id: string;
  name: string;
  type: ProviderType;
  description?: string;
  categories: string[];
  locations: ProviderLocation[];
  contact: ProviderContact;
  services: Omit<ProviderService, 'active'>[];
  acceptingReferrals: boolean;
  verifiedAt?: Date;
}

export function toPublicProvider(provider: Provider): PublicProvider {
  const result: PublicProvider = {
    id: provider.id,
    name: provider.name,
    type: provider.type,
    categories: provider.categories,
    locations: provider.locations,
    contact: provider.contact,
    services: provider.services
      .filter((service) => service.active)
      .map(({ active: _active, ...service }) => service),
    acceptingReferrals: provider.acceptingReferrals,
  };
  if (provider.description) result.description = provider.description;
  if (provider.verification.at && provider.verification.status === 'verified') {
    result.verifiedAt = provider.verification.at;
  }
  return result;
}

/** Listed publicly and able to receive referrals. */
export function isListed(provider: Provider) {
  return provider.verification.status === 'verified' && provider.active && !provider.archivedAt;
}
