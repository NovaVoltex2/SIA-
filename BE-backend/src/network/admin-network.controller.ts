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

@ApiTags('admin: categories')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin' })
@Can(NetworkPolicy, 'manage')
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list() {
    return this.categories.listAll();
  }

  @Post()
  @ApiConflictResponse({ description: 'The slug is taken' })
  create(@Body({ schema: createCategorySchema }) body: CreateCategoryInput) {
    return this.categories.create(body);
  }

  /** Slugs never change (providers and requests refer to them); deactivate instead. */
  @Patch(':slug')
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

  /** Starts as `pending`: not in the directory until verified. */
  @Post()
  @ApiBadRequestResponse({ description: 'Invalid body, or unknown categories' })
  create(@Body({ schema: createProviderSchema }) body: CreateProviderInput) {
    return this.providers.create(body);
  }

  @Get()
  list(@Query({ schema: adminProvidersQuerySchema }) query: AdminProvidersQuery) {
    return this.providers.adminSearch(query);
  }

  @Get(':id')
  get(@Param('id', { schema: objectId }) id: string) {
    return this.providers.get(id);
  }

  @Patch(':id')
  update(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: updateProviderSchema }) body: UpdateProviderInput,
  ) {
    return this.providers.update(id, body);
  }

  /** Archives: hidden everywhere, kept so past referrals still resolve. */
  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Archived' })
  async archive(@Param('id', { schema: objectId }) id: string) {
    await this.providers.archive(id);
  }

  @Post(':id/verify')
  @HttpCode(200)
  @ApiBadRequestResponse({ description: 'Archived, or no contact method yet' })
  verify(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: verifyProviderSchema }) body: VerifyProviderInput,
  ) {
    return this.providers.verify(id, body.note);
  }

  /** Takes the provider out of the directory; the note says why (shown to admins). */
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: rejectProviderSchema }) body: RejectProviderInput,
  ) {
    return this.providers.reject(id, body.note);
  }

  @Post(':id/services')
  addService(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: createServiceSchema }) body: CreateServiceInput,
  ) {
    return this.providers.addService(id, body);
  }

  @Patch(':id/services/:serviceId')
  updateService(
    @Param('id', { schema: objectId }) id: string,
    @Param('serviceId', { schema: objectId }) serviceId: string,
    @Body({ schema: updateServiceSchema }) body: UpdateServiceInput,
  ) {
    return this.providers.updateService(id, serviceId, body);
  }

  @Delete(':id/services/:serviceId')
  @HttpCode(204)
  async removeService(
    @Param('id', { schema: objectId }) id: string,
    @Param('serviceId', { schema: objectId }) serviceId: string,
  ) {
    await this.providers.removeService(id, serviceId);
  }
}
