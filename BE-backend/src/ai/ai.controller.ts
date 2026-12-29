import { Body, ConflictException, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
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
import { Audited } from '../audit/audited.decorator.js';
import { changedFields } from '../audit/audit.types.js';
import type { User } from '../users/user.types.js';
import { AiModelPolicy } from './ai-model.policy.js';
import { AiRegistry, describeModel } from './ai-registry.service.js';
import { AiUsageService } from './ai-usage.service.js';
import {
  capabilitySchema,
  providerNameSchema,
  saveProviderSchema,
  saveRouteSchema,
  usageQuerySchema,
  type SaveProviderInput,
  type SaveRouteInput,
  type UsageQuery,
} from './ai.schemas.js';
import type { Capability } from './ai.types.js';
import { PROVIDER_PRESETS } from './provider-presets.js';
import { ProviderRunner } from './provider-runner.js';

/** Providers, models and what serves each capability, changeable without a restart. Keys go in, never out. */
@ApiTags('admin: AI providers')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a super_admin' })
@Can(AiModelPolicy, 'manage')
@Controller('admin/ai')
export class AiController {
  constructor(
    private readonly registry: AiRegistry,
    private readonly runner: ProviderRunner,
    private readonly usage: AiUsageService,
  ) {}

  @ApiOperation({
    summary: 'See all AI providers and what they serve',
    description:
      'Every provider with its models, state and whether it has a key (never the key), and the provider and model serving each capability. `health` is what the app instance answering has seen.',
  })
  @Get()
  async overview() {
    const { providers, ...rest } = await this.registry.overview();
    return { ...rest, providers: providers.map((provider) => ({ ...provider, health: this.runner.health(provider.name) })) };
  }

  @ApiOperation({
    summary: 'See AI usage and estimated cost',
    description: 'Requests, failures, tokens, latency and estimated cost per capability and model over the last days. Costs use the prices set on the models.',
  })
  @Get('usage')
  usageReport(@Query({ schema: usageQuerySchema }) query: UsageQuery) {
    return this.usage.report(query.days);
  }

  @ApiOperation({
    summary: 'Configure an AI provider',
    description:
      'Sets the key, limits, models or state of a built-in provider, or registers another one (adapter and baseUrl). Fields left out keep their value; `models` replaces the models added before. The key is stored encrypted; changing baseUrl removes it.',
  })
  @ApiBadRequestResponse({ description: 'Unknown adapter, missing address, or a built-in address' })
  @ApiConflictResponse({ description: 'It would stop serving a capability that uses it' })
  @Put('providers/:name')
  @Audited('ai_provider.saved', {
    resourceType: 'ai_provider',
    idParam: 'name',
    meta: ({ body }) => ({ fields: changedFields(body) }),
  })
  saveProvider(
    @CurrentUser() user: User,
    @Param('name', { schema: providerNameSchema }) name: string,
    @Body({ schema: saveProviderSchema }) input: SaveProviderInput,
  ) {
    const adapter = input.adapter ?? (PROVIDER_PRESETS as Record<string, { adapter: string }>)[name]?.adapter ?? this.registry.adapterOf(name);
    const { models, ...rest } = input;
    return this.registry.saveProvider(
      name,
      { ...rest, ...(models && { models: models.map((model) => describeModel(name, adapter, model)) }) },
      user.id,
    );
  }

  @ApiOperation({
    summary: 'Remove an AI provider',
    description: 'Forgets a registered provider and its key. On a built-in one, undoes every change (back to the environment).',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'It serves a capability' })
  @HttpCode(204)
  @Delete('providers/:name')
  @Audited('ai_provider.removed', { resourceType: 'ai_provider', idParam: 'name' })
  removeProvider(@Param('name', { schema: providerNameSchema }) name: string) {
    return this.registry.removeProvider(name);
  }

  @ApiOperation({
    summary: 'Test an AI provider',
    description: 'Calls the provider to check its address and key, and lists the models the key can use. Sends no student data and generates nothing.',
  })
  @ApiNotFoundResponse()
  @HttpCode(200)
  @Post('providers/:name/test')
  testProvider(@Param('name', { schema: providerNameSchema }) name: string) {
    return this.registry.checkProvider(name);
  }

  @ApiOperation({
    summary: 'Choose the model for a capability',
    description:
      'Which provider and model serve a capability, its settings, and up to three fallbacks tried in order when it is down or limited. Every one is checked for compatibility and availability first. Embeddings are changed through /admin/ai/embeddings.',
  })
  @ApiConflictResponse({ description: 'Not allowed, not configured, incompatible or unavailable' })
  @Put('routes/:capability')
  @Audited('ai_route.changed', {
    resourceType: 'ai_route',
    idParam: 'capability',
    meta: ({ body }) => {
      const { provider, model, fallbacks } = body as SaveRouteInput;
      return { provider, model, fallbacks: (fallbacks ?? []).map((target) => `${target.provider}/${target.model}`.slice(0, 100)) };
    },
  })
  saveRoute(
    @CurrentUser() user: User,
    @Param('capability', { schema: capabilitySchema }) capability: Capability,
    @Body({ schema: saveRouteSchema }) { fallbacks, ...target }: SaveRouteInput,
  ) {
    refuseEmbedding(capability);
    return this.registry.saveRoute(capability, target, fallbacks, user.id);
  }

  @ApiOperation({
    summary: 'Reset the model for a capability',
    description: "Back to the environment's default; capabilities without one are switched off.",
  })
  @ApiConflictResponse({ description: 'Embeddings are changed through /admin/ai/embeddings' })
  @Delete('routes/:capability')
  @Audited('ai_route.reset', { resourceType: 'ai_route', idParam: 'capability' })
  resetRoute(@Param('capability', { schema: capabilitySchema }) capability: Capability) {
    refuseEmbedding(capability);
    return this.registry.resetRoute(capability);
  }
}

/** Switching embeddings without re-indexing would make every document unfindable. */
function refuseEmbedding(capability: Capability) {
  if (capability === 'embedding') {
    throw new ConflictException('Stored documents only match the model that embedded them: re-index with the new one through /admin/ai/embeddings');
  }
}
