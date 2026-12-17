import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { ProviderEntity, type ServiceRow } from './network.schema.js';
import type {
  Provider,
  ProviderContact,
  ProviderLocation,
  ProviderService,
  ProviderType,
  Verification,
  VerificationStatus,
} from './network.types.js';

export interface NewProvider {
  name: string;
  type: ProviderType;
  description?: string;
  categories: string[];
  locations: ProviderLocation[];
  contact: ProviderContact;
  acceptingReferrals: boolean;
  verification?: Verification;
}

export type ProviderChanges = Partial<
  Pick<
    Provider,
    | 'name'
    | 'type'
    | 'description'
    | 'categories'
    | 'locations'
    | 'contact'
    | 'active'
    | 'acceptingReferrals'
  >
>;

export type NewService = Omit<ProviderService, 'id'>;
export type ServiceChanges = Partial<NewService>;

export interface ProviderSearch {
  q?: string;
  category?: string;
  type?: ProviderType;
  city?: string;
  verification?: VerificationStatus;
  /** Verified, active and not archived only. */
  listedOnly: boolean;
  includeArchived: boolean;
  page: number;
  limit: number;
}

export interface ProviderPage {
  items: Provider[];
  page: number;
  limit: number;
  total: number;
}

type ProviderRow = ProviderEntity & { _id: { toString(): string } };

@Injectable()
export class ProvidersRepository implements OnModuleInit {
  constructor(
    @InjectModel(ProviderEntity.name) private readonly providers: Model<ProviderEntity>,
  ) {}

  /** autoIndex is off in production; the text index must exist for search. Idempotent. */
  async onModuleInit() {
    await this.providers.createIndexes();
  }

  async create(data: NewProvider): Promise<Provider> {
    const doc = await this.providers.create(data);
    return toProvider(doc.toObject() as ProviderRow);
  }

  async findById(id: string): Promise<Provider | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.providers.findById(id).lean<ProviderRow>();
    return row ? toProvider(row) : null;
  }

  async findManyByIds(ids: readonly string[]): Promise<Map<string, Provider>> {
    const rows = await this.providers
      .find({ _id: { $in: [...new Set(ids)].filter((id) => isValidObjectId(id)) } })
      .lean<ProviderRow[]>();
    return new Map(rows.map((row) => [row._id.toString(), toProvider(row)]));
  }

  /** For linking staff accounts: the provider exists and isn't archived. */
  async isAssignable(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    return (
      (await this.providers.countDocuments(
        { _id: id, archivedAt: { $exists: false } },
        { limit: 1 },
      )) > 0
    );
  }

  async update(id: string, changes: ProviderChanges): Promise<Provider | null> {
    return this.findAndUpdate(id, { $set: changes });
  }

  async setVerification(id: string, verification: Verification): Promise<Provider | null> {
    return this.findAndUpdate(id, { $set: { verification } });
  }

  async archive(id: string, at = new Date()): Promise<Provider | null> {
    return this.findAndUpdate(id, { $set: { archivedAt: at, active: false } });
  }

  /** Returns the provider with the new service last in `services`. */
  async addService(providerId: string, service: NewService): Promise<Provider | null> {
    return this.findAndUpdate(providerId, { $push: { services: service } });
  }

  async updateService(
    providerId: string,
    serviceId: string,
    changes: ServiceChanges,
  ): Promise<Provider | null> {
    if (!isValidObjectId(providerId) || !isValidObjectId(serviceId)) return null;
    const $set = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [`services.$.${key}`, value]),
    );
    const row = await this.providers
      .findOneAndUpdate(
        { _id: providerId, 'services._id': serviceId },
        { $set },
        { new: true, runValidators: true },
      )
      .lean<ProviderRow>();
    return row ? toProvider(row) : null;
  }

  /** False when there was no such service. */
  async removeService(providerId: string, serviceId: string): Promise<boolean> {
    if (!isValidObjectId(providerId) || !isValidObjectId(serviceId)) return false;
    const result = await this.providers.updateOne(
      { _id: providerId, 'services._id': serviceId },
      { $pull: { services: { _id: serviceId } } },
    );
    return result.modifiedCount === 1;
  }

  /** Text search ranked by relevance (or by name without `q`), page by page. */
  async search(query: ProviderSearch): Promise<ProviderPage> {
    const filter: QueryFilter<ProviderEntity> = {};
    if (query.listedOnly) {
      filter['verification.status'] = 'verified';
      filter.active = true;
      filter.archivedAt = { $exists: false };
    } else {
      if (!query.includeArchived) filter.archivedAt = { $exists: false };
      if (query.verification) filter['verification.status'] = query.verification;
    }
    if (query.q) filter.$text = { $search: query.q };
    if (query.type) filter.type = query.type;
    if (query.category) {
      filter.$or = [{ categories: query.category }, { 'services.categories': query.category }];
    }
    if (query.city) {
      filter['locations.city'] = new RegExp(`^${escapeRegExp(query.city)}$`, 'i');
    }

    const sort: Record<string, 1 | -1 | { $meta: 'textScore' }> = query.q
      ? { score: { $meta: 'textScore' }, _id: 1 }
      : { name: 1, _id: 1 };

    const [rows, total] = await Promise.all([
      this.providers
        .find(filter)
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<ProviderRow[]>(),
      this.providers.countDocuments(filter),
    ]);
    return { items: rows.map(toProvider), page: query.page, limit: query.limit, total };
  }

  private async findAndUpdate(id: string, update: object): Promise<Provider | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.providers
      .findByIdAndUpdate(id, update, { new: true, runValidators: true })
      .lean<ProviderRow>();
    return row ? toProvider(row) : null;
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Optional fields are left out rather than set to undefined or null. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ) as T;
}

function toService(row: ServiceRow): ProviderService {
  return compact({
    id: row._id.toString(),
    name: row.name,
    description: row.description,
    categories: [...(row.categories ?? [])],
    eligibility: row.eligibility,
    hours: row.hours,
    howToAccess: row.howToAccess,
    active: row.active,
  });
}

function toProvider(row: ProviderRow): Provider {
  return compact({
    id: row._id.toString(),
    name: row.name,
    type: row.type,
    description: row.description,
    categories: [...row.categories],
    locations: (row.locations ?? []).map((location) => compact({ ...location })),
    contact: compact({ ...row.contact }),
    services: (row.services ?? []).map(toService),
    verification: compact({ ...row.verification }),
    active: row.active,
    acceptingReferrals: row.acceptingReferrals,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}
