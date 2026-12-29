import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { objectId } from '../users/users.schemas.js';
import { CategoriesService } from './categories.service.js';
import { NetworkPolicy } from './network.policy.js';
import {
  adminProvidersQuerySchema,
  createCategorySchema,
  createProviderSchema,
  createServiceSchema,
  rejectProviderSchema,
  slug,
  updateCategorySchema,
  updateProviderSchema,
  updateServiceSchema,
  verifyProviderSchema,
  type AdminProvidersQuery,
  type CreateCategoryInput,
  type CreateProviderInput,
  type CreateServiceInput,
  type RejectProviderInput,
  type UpdateCategoryInput,
  type UpdateProviderInput,
  type UpdateServiceInput,
  type VerifyProviderInput,
} from './network.schemas.js';
import { ProvidersService } from './providers.service.js';
import { Audited } from '../audit/audited.decorator.js';
import { changedFields } from '../audit/audit.types.js';

@ApiTags('admin: categories')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin' })
@Can(NetworkPolicy, 'manage')
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @ApiOperation({ summary: 'List every category', description: 'Inactive ones included.' })
  @Get()
  list() {
    return this.categories.listAll();
  }

  @ApiOperation({ summary: 'Create a category' })
  @Post()
  @Audited('category.created', { resourceType: 'category', idFromResult: 'slug' })
  @ApiConflictResponse({ description: 'The slug is taken' })
  create(@Body({ schema: createCategorySchema }) body: CreateCategoryInput) {
    return this.categories.create(body);
  }

  @ApiOperation({
    summary: 'Update a category',
    description: 'Slugs never change (providers and requests refer to them); deactivate instead.',
  })
  @Patch(':slug')
  @Audited('category.updated', { resourceType: 'category', idParam: 'slug', meta: ({ body }) => ({ fields: changedFields(body) }) })
  @ApiNotFoundResponse({ description: 'No such category' })
  update(
    @Param('slug', { schema: slug }) categorySlug: string,
    @Body({ schema: updateCategorySchema }) body: UpdateCategoryInput,
  ) {
    return this.categories.update(categorySlug, body);
  }
}

@ApiTags('admin: providers')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin' })
@ApiNotFoundResponse({ description: 'No such provider' })
@Can(NetworkPolicy, 'manage')
@Controller('admin/providers')
export class AdminProvidersController {
  constructor(private readonly providers: ProvidersService) {}

  @ApiOperation({
    summary: 'Register a provider',
    description: 'Starts as `pending`: not in the directory until verified.',
  })
  @Post()
  @Audited('provider.created', { resourceType: 'provider', idFromResult: 'id' })
  @ApiBadRequestResponse({ description: 'Invalid body, or unknown categories' })
  create(@Body({ schema: createProviderSchema }) body: CreateProviderInput) {
    return this.providers.create(body);
  }

  @ApiOperation({
    summary: 'List and search providers',
    description: 'Any verification status, unlike the public directory. Archived providers only on request.',
  })
  @Get()
  list(@Query({ schema: adminProvidersQuerySchema }) query: AdminProvidersQuery) {
    return this.providers.adminSearch(query);
  }

  @ApiOperation({ summary: 'Get a provider' })
  @Get(':id')
  get(@Param('id', { schema: objectId }) id: string) {
    return this.providers.get(id);
  }

  @ApiOperation({ summary: 'Update a provider' })
  @Patch(':id')
  @Audited('provider.updated', { resourceType: 'provider', idParam: 'id', meta: ({ body }) => ({ fields: changedFields(body) }) })
  update(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: updateProviderSchema }) body: UpdateProviderInput,
  ) {
    return this.providers.update(id, body);
  }

  @ApiOperation({
    summary: 'Archive a provider',
    description: 'Archives: hidden everywhere, kept so past referrals still resolve.',
  })
  @Delete(':id')
  @Audited('provider.archived', { resourceType: 'provider', idParam: 'id' })
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Archived' })
  async archive(@Param('id', { schema: objectId }) id: string) {
    await this.providers.archive(id);
  }

  @ApiOperation({
    summary: 'Verify a provider',
    description: 'Lists it in the public directory once it is active. It needs at least one contact method.',
  })
  @Post(':id/verify')
  @Audited('provider.verified', { resourceType: 'provider', idParam: 'id' })
  @HttpCode(200)
  @ApiBadRequestResponse({ description: 'Archived, or no contact method yet' })
  verify(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: verifyProviderSchema }) body: VerifyProviderInput,
  ) {
    return this.providers.verify(id, body.note);
  }

  @ApiOperation({
    summary: 'Reject a provider',
    description: 'Takes the provider out of the directory; the note says why (shown to admins).',
  })
  @Post(':id/reject')
  @Audited('provider.rejected', { resourceType: 'provider', idParam: 'id' })
  @HttpCode(200)
  reject(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: rejectProviderSchema }) body: RejectProviderInput,
  ) {
    return this.providers.reject(id, body.note);
  }

  @ApiOperation({ summary: 'Add a service to a provider' })
  @Post(':id/services')
  @Audited('provider.service_added', { resourceType: 'provider', idParam: 'id' })
  addService(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: createServiceSchema }) body: CreateServiceInput,
  ) {
    return this.providers.addService(id, body);
  }

  @ApiOperation({ summary: "Update a provider's service" })
  @Patch(':id/services/:serviceId')
  @Audited('provider.service_updated', { resourceType: 'provider', idParam: 'id', meta: ({ body }) => ({ fields: changedFields(body) }) })
  updateService(
    @Param('id', { schema: objectId }) id: string,
    @Param('serviceId', { schema: objectId }) serviceId: string,
    @Body({ schema: updateServiceSchema }) body: UpdateServiceInput,
  ) {
    return this.providers.updateService(id, serviceId, body);
  }

  @ApiOperation({ summary: "Remove a provider's service" })
  @Delete(':id/services/:serviceId')
  @Audited('provider.service_removed', { resourceType: 'provider', idParam: 'id' })
  @HttpCode(204)
  async removeService(
    @Param('id', { schema: objectId }) id: string,
    @Param('serviceId', { schema: objectId }) serviceId: string,
  ) {
    await this.providers.removeService(id, serviceId);
  }
}
