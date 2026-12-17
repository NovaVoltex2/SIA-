import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminCategoriesController, AdminProvidersController } from './admin-network.controller.js';
import { CategoriesRepository } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';
import { DirectoryController } from './directory.controller.js';
import { NetworkPolicy } from './network.policy.js';
import {
  CategoryEntity,
  CategorySchema,
  ProviderEntity,
  ProviderSchema,
} from './network.schema.js';
import { PortalProviderController } from './portal-provider.controller.js';
import { ProvidersRepository } from './providers.repository.js';
import { ProvidersService } from './providers.service.js';

/** SIA Network: categories, providers and their services, verification, public directory. */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CategoryEntity.name, schema: CategorySchema },
      { name: ProviderEntity.name, schema: ProviderSchema },
    ]),
  ],
  controllers: [
    DirectoryController,
    AdminCategoriesController,
    AdminProvidersController,
    PortalProviderController,
  ],
  providers: [
    CategoriesRepository,
    CategoriesService,
    ProvidersRepository,
    ProvidersService,
    NetworkPolicy,
  ],
  // ProvidersRepository: users check staff links; Response (next) routes referrals to providers.
  exports: [ProvidersRepository, CategoriesRepository, ProvidersService],
})
export class NetworkModule {}
