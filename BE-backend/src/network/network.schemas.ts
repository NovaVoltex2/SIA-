import { z } from 'zod';
import { email } from '../auth/auth.schemas.js';
import {
  PROVIDER_TYPES,
  SENSITIVITIES,
  URGENCIES,
  VERIFICATION_STATUSES,
} from './network.types.js';

const text = (max: number) => z.string().trim().min(1).max(max);

export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be lowercase words joined by hyphens');

/** Distinct category slugs. */
const categories = (min: number) =>
  z
    .array(slug)
    .min(min)
    .max(20)
    .transform((value) => [...new Set(value)]);

const phone = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{6,14}$/, 'must be in international format, e.g. +237670000000');

// ── Categories ────────────────────────────────────────────────────────────────

export const createCategorySchema = z.strictObject({
  slug,
  label: text(80),
  description: text(500).optional(),
  sensitivity: z.enum(SENSITIVITIES).default('low'),
  defaultUrgency: z.enum(URGENCIES).default('medium'),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z
  .strictObject({
    label: text(80),
    description: text(500),
    sensitivity: z.enum(SENSITIVITIES),
    defaultUrgency: z.enum(URGENCIES),
    active: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

// ── Providers ─────────────────────────────────────────────────────────────────

export const locationSchema = z.strictObject({
  label: text(120),
  city: text(80),
  region: text(80).optional(),
  address: text(200).optional(),
});

export const contactSchema = z.strictObject({
  email: email.optional(),
  phone: phone.optional(),
  whatsapp: phone.optional(),
  website: z.url({ protocol: /^https?$/ }).max(300).optional(),
});

/** What a provider's own staff may change from the portal. */
const listingFields = {
  description: text(2000),
  locations: z.array(locationSchema).max(20),
  contact: contactSchema,
  acceptingReferrals: z.boolean(),
};

/** What only admins may change: it's what verification approved. */
const identityFields = {
  name: text(150),
  type: z.enum(PROVIDER_TYPES),
  categories: categories(1),
};

export const createProviderSchema = z.strictObject({
  ...identityFields,
  description: listingFields.description.optional(),
  locations: listingFields.locations.default([]),
  contact: contactSchema.default({}),
  acceptingReferrals: z.boolean().default(true),
});
export type CreateProviderInput = z.infer<typeof createProviderSchema>;

export const updateProviderSchema = z
  .strictObject({ ...identityFields, ...listingFields, active: z.boolean() })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateProviderInput = z.infer<typeof updateProviderSchema>;

export const portalUpdateProviderSchema = z
  .strictObject(listingFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type PortalUpdateProviderInput = z.infer<typeof portalUpdateProviderSchema>;

export const verifyProviderSchema = z.strictObject({ note: text(500).optional() });
export type VerifyProviderInput = z.infer<typeof verifyProviderSchema>;

export const rejectProviderSchema = z.strictObject({ note: text(500) });
export type RejectProviderInput = z.infer<typeof rejectProviderSchema>;

// ── Services ──────────────────────────────────────────────────────────────────

const serviceFields = {
  name: text(150),
  description: text(2000),
  categories: categories(0),
  eligibility: text(500),
  hours: text(200),
  howToAccess: text(1000),
  active: z.boolean(),
};

export const createServiceSchema = z.strictObject({
  name: serviceFields.name,
  description: serviceFields.description.optional(),
  categories: serviceFields.categories.default([]),
  eligibility: serviceFields.eligibility.optional(),
  hours: serviceFields.hours.optional(),
  howToAccess: serviceFields.howToAccess.optional(),
  active: z.boolean().default(true),
});
export type CreateServiceInput = z.infer<typeof createServiceSchema>;

export const updateServiceSchema = z
  .strictObject(serviceFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;

// ── Queries ───────────────────────────────────────────────────────────────────

const paging = {
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};

export const directoryQuerySchema = z.object({
  q: text(100).optional(),
  category: slug.optional(),
  type: z.enum(PROVIDER_TYPES).optional(),
  city: text(80).optional(),
  ...paging,
});
export type DirectoryQuery = z.infer<typeof directoryQuerySchema>;

export const adminProvidersQuerySchema = directoryQuerySchema.extend({
  verification: z.enum(VERIFICATION_STATUSES).optional(),
  archived: z.stringbool().default(false),
});
export type AdminProvidersQuery = z.infer<typeof adminProvidersQuerySchema>;
