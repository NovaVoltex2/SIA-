import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CategoriesService } from './categories.service.js';
import { NetworkPolicy } from './network.policy.js';
import {
  isListed,
  toPublicProvider,
  type Provider,
  type ProviderService,
  type PublicProvider,
} from './network.types.js';
import type {
  AdminProvidersQuery,
  CreateProviderInput,
  CreateServiceInput,
  DirectoryQuery,
  PortalUpdateProviderInput,
  UpdateProviderInput,
  UpdateServiceInput,
} from './network.schemas.js';
import { ProvidersRepository, type ProviderPage } from './providers.repository.js';

@Injectable()
export class ProvidersService {
  constructor(
    private readonly providers: ProvidersRepository,
    private readonly categories: CategoriesService,
    private readonly authorization: AuthorizationService,
    private readonly context: AuthenticationContext,
  ) {}

  // ── Public directory ────────────────────────────────────────────────────────

  async searchDirectory(
    query: DirectoryQuery,
  ): Promise<Omit<ProviderPage, 'items'> & { items: PublicProvider[] }> {
    const page = await this.providers.search({ ...query, listedOnly: true, includeArchived: false });
    return { ...page, items: page.items.map(toPublicProvider) };
  }

  /** 404 unless listed: unverified, hidden and archived providers don't exist publicly. */
  async getListed(id: string): Promise<PublicProvider> {
    const provider = await this.providers.findById(id);
    if (!provider || !isListed(provider)) throw new NotFoundException('Provider not found');
    return toPublicProvider(provider);
  }

  // ── Admin ───────────────────────────────────────────────────────────────────

  adminSearch(query: AdminProvidersQuery): Promise<ProviderPage> {
    const { archived, ...rest } = query;
    return this.providers.search({ ...rest, listedOnly: false, includeArchived: archived });
  }

  /** New providers start as `pending` and stay out of the directory until verified. */
  async create(input: CreateProviderInput): Promise<Provider> {
    await this.categories.assertUsable(input.categories);
    return this.providers.create(input);
  }

  async get(id: string): Promise<Provider> {
    const provider = await this.providers.findById(id);
    if (!provider) throw new NotFoundException('Provider not found');
    return provider;
  }

  async update(id: string, changes: UpdateProviderInput): Promise<Provider> {
    if (changes.categories) await this.categories.assertUsable(changes.categories);
    return this.found(await this.providers.update(id, changes));
  }

  /** Hidden everywhere and no longer assignable to staff; kept for past referrals. */
  async archive(id: string): Promise<void> {
    this.found(await this.providers.archive(id));
  }

  async verify(id: string, note?: string): Promise<Provider> {
    const provider = await this.get(id);
    if (provider.archivedAt) throw new BadRequestException('An archived provider cannot be verified');
    const { email, phone, whatsapp, website } = provider.contact;
    if (!email && !phone && !whatsapp && !website) {
      throw new BadRequestException('Add at least one contact method before verifying');
    }
    return this.setVerification(id, 'verified', note);
  }

  async reject(id: string, note: string): Promise<Provider> {
    await this.get(id);
    return this.setVerification(id, 'rejected', note);
  }

  // ── Provider portal (the signed-in staff member's own provider) ─────────────

  async getOwn(): Promise<Provider> {
    const provider = await this.providers.findById(this.context.requireUser().providerId ?? '');
    if (!provider || provider.archivedAt) throw new NotFoundException('Provider not found');
    return provider;
  }

  async updateOwn(changes: PortalUpdateProviderInput): Promise<Provider> {
    const provider = await this.getOwn();
    await this.authorizeEdit(provider);
    return this.found(await this.providers.update(provider.id, changes));
  }

  // ── Services (admin, or the provider's own staff) ───────────────────────────

  async addService(providerId: string, input: CreateServiceInput): Promise<ProviderService> {
    await this.authorizeEdit(await this.get(providerId));
    await this.categories.assertUsable(input.categories);
    const provider = this.found(await this.providers.addService(providerId, input));
    return provider.services[provider.services.length - 1];
  }

  async updateService(
    providerId: string,
    serviceId: string,
    changes: UpdateServiceInput,
  ): Promise<ProviderService> {
    await this.authorizeEdit(await this.get(providerId));
    if (changes.categories) await this.categories.assertUsable(changes.categories);
    const provider = await this.providers.updateService(providerId, serviceId, changes);
    const service = provider?.services.find((item) => item.id === serviceId);
    if (!service) throw new NotFoundException('Service not found');
    return service;
  }

  async removeService(providerId: string, serviceId: string): Promise<void> {
    await this.authorizeEdit(await this.get(providerId));
    if (!(await this.providers.removeService(providerId, serviceId))) {
      throw new NotFoundException('Service not found');
    }
  }

  private async authorizeEdit(provider: Provider) {
    await this.authorization.authorize(NetworkPolicy, 'edit', this.context.requireUser(), provider);
  }

  private async setVerification(id: string, status: 'verified' | 'rejected', note?: string) {
    return this.found(
      await this.providers.setVerification(id, {
        status,
        by: this.context.requireUser().id,
        at: new Date(),
        ...(note && { note }),
      }),
    );
  }

  private found(provider: Provider | null): Provider {
    if (!provider) throw new NotFoundException('Provider not found');
    return provider;
  }
}
