import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger';
import { objectId } from '../users/users.schemas.js';
import { NetworkPolicy } from './network.policy.js';
import {
  createServiceSchema,
  portalUpdateProviderSchema,
  updateServiceSchema,
  type CreateServiceInput,
  type PortalUpdateProviderInput,
  type UpdateServiceInput,
} from './network.schemas.js';
import { ProvidersService } from './providers.service.js';
import { Audited } from '../audit/audited.decorator.js';
import { changedFields } from '../audit/audit.types.js';

/**
 * Provider staff keep their own listing current: description, locations, contact,
 * whether they take referrals, and their services. Name, type and categories stay with admins.
 */
@ApiTags('portal: provider')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not staff of a provider' })
@Can(NetworkPolicy, 'portal')
@Controller('portal/provider')
export class PortalProviderController {
  constructor(private readonly providers: ProvidersService) {}

  @Get()
  @ApiNotFoundResponse({ description: 'The provider was archived' })
  get() {
    return this.providers.getOwn();
  }

  @Patch()
  @Audited('provider.updated', { resourceType: 'provider', idFromResult: 'id', meta: ({ body }) => ({ fields: changedFields(body) }) })
  update(@Body({ schema: portalUpdateProviderSchema }) body: PortalUpdateProviderInput) {
    return this.providers.updateOwn(body);
  }

  @Post('services')
  async addService(@Body({ schema: createServiceSchema }) body: CreateServiceInput) {
    const provider = await this.providers.getOwn();
    return this.providers.addService(provider.id, body);
  }

  @Patch('services/:serviceId')
  async updateService(
    @Param('serviceId', { schema: objectId }) serviceId: string,
    @Body({ schema: updateServiceSchema }) body: UpdateServiceInput,
  ) {
    const provider = await this.providers.getOwn();
    return this.providers.updateService(provider.id, serviceId, body);
  }

  @Delete('services/:serviceId')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Removed' })
  async removeService(@Param('serviceId', { schema: objectId }) serviceId: string) {
    const provider = await this.providers.getOwn();
    await this.providers.removeService(provider.id, serviceId);
  }
}
