import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import {
  PROVIDER_TYPES,
  SENSITIVITIES,
  URGENCIES,
  VERIFICATION_STATUSES,
  type ProviderContact,
  type ProviderLocation,
  type ProviderType,
  type Sensitivity,
  type Urgency,
  type Verification,
} from './network.types.js';

@Schema({ collection: 'categories', timestamps: true })
export class CategoryEntity {
  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  slug: string;

  @Prop({ type: String, required: true, trim: true })
  label: string;

  @Prop({ type: String, trim: true })
  description?: string;

  @Prop({ type: String, enum: SENSITIVITIES, required: true, default: 'low' })
  sensitivity: Sensitivity;

  @Prop({ type: String, enum: URGENCIES, required: true, default: 'medium' })
  defaultUrgency: Urgency;

  @Prop({ type: Boolean, required: true, default: true })
  active: boolean;

  createdAt: Date;
  updatedAt: Date;
}
export const CategorySchema = SchemaFactory.createForClass(CategoryEntity);

const LocationSchema = new MongooseSchema<ProviderLocation>(
  {
    label: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    region: { type: String, trim: true },
    address: { type: String, trim: true },
  },
  { _id: false },
);

const ContactSchema = new MongooseSchema<ProviderContact>(
  {
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, trim: true },
    whatsapp: { type: String, trim: true },
    website: { type: String, trim: true },
  },
  { _id: false },
);

export interface ServiceRow {
  _id: { toString(): string };
  name: string;
  description?: string;
  categories: string[];
  eligibility?: string;
  hours?: string;
  howToAccess?: string;
  active: boolean;
}

/** Services keep their own _id so they can be edited and referred to one by one. */
const ServiceSchema = new MongooseSchema<ServiceRow>({
  name: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  categories: { type: [String], default: [] },
  eligibility: { type: String, trim: true },
  hours: { type: String, trim: true },
  howToAccess: { type: String, trim: true },
  active: { type: Boolean, required: true, default: true },
});

const VerificationSchema = new MongooseSchema<Verification>(
  {
    status: { type: String, enum: VERIFICATION_STATUSES, required: true, default: 'pending' },
    by: { type: String },
    at: { type: Date },
    note: { type: String, trim: true },
  },
  { _id: false },
);

@Schema({ collection: 'providers', timestamps: true })
export class ProviderEntity {
  @Prop({ type: String, required: true, trim: true })
  name: string;

  @Prop({ type: String, enum: PROVIDER_TYPES, required: true })
  type: ProviderType;

  @Prop({ type: String, trim: true })
  description?: string;

  @Prop({ type: [String], required: true, default: [] })
  categories: string[];

  @Prop({ type: [LocationSchema], default: [] })
  locations: ProviderLocation[];

  @Prop({ type: ContactSchema, default: () => ({}) })
  contact: ProviderContact;

  @Prop({ type: [ServiceSchema], default: [] })
  services: ServiceRow[];

  @Prop({ type: VerificationSchema, default: () => ({ status: 'pending' }) })
  verification: Verification;

  @Prop({ type: Boolean, required: true, default: true })
  active: boolean;

  @Prop({ type: Boolean, required: true, default: true })
  acceptingReferrals: boolean;

  @Prop({ type: Date })
  archivedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const ProviderSchema = SchemaFactory.createForClass(ProviderEntity);

// Directory search: one text index over providers and their services. English stemming
// ("counselling" finds "counsel"); a later move to Atlas Search would add French analysis.
ProviderSchema.index(
  { name: 'text', description: 'text', 'services.name': 'text', 'services.description': 'text' },
  {
    name: 'provider_text',
    default_language: 'english',
    weights: { name: 10, 'services.name': 5, description: 2, 'services.description': 1 },
  },
);
ProviderSchema.index({ 'verification.status': 1, active: 1, categories: 1 });
ProviderSchema.index({ 'services.categories': 1 });
ProviderSchema.index({ 'locations.city': 1 });
