import { Body, Controller, Delete, Get, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { providerNameSchema } from '../ai/ai.schemas.js';
import { Audited } from '../audit/audited.decorator.js';
import type { User } from '../users/user.types.js';
import { AiModelPolicy } from '../ai/ai-model.policy.js';
import { ModelSwitchService } from './model-switch.service.js';

const aiModelSchema = z.strictObject({ provider: providerNameSchema });
type AiModelInput = z.infer<typeof aiModelSchema>;

/** The chat model in use, switchable without a restart. `/admin/ai` does the same with every option. */
@ApiTags('admin: AI model')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a super_admin' })
@Can(AiModelPolicy, 'manage')
@Controller('admin/ai-model')
export class AiModelController {
  constructor(private readonly models: ModelSwitchService) {}

  @ApiOperation({
    summary: 'See which AI model answers',
    description: 'The model in use, the default, and which others are ready.',
  })
  @Get()
  status() {
    return this.models.status();
  }

  @ApiOperation({
    summary: 'Switch the AI model',
    description:
      "Switches the chat model for every instance (within seconds) to the provider's usual model. For another model, settings or fallbacks use /admin/ai/routes/chat. Embeddings don't change.",
  })
  @Put()
  @ApiConflictResponse({ description: 'Provider not allowed or not configured here, unreachable, or without the model' })
  @Audited('ai_model.changed', {
    resourceType: 'ai_model',
    meta: ({ body }) => ({ provider: (body as AiModelInput).provider }),
  })
  use(@CurrentUser() user: User, @Body({ schema: aiModelSchema }) input: AiModelInput) {
    return this.models.use(input.provider, user.id);
  }

  @ApiOperation({ summary: 'Go back to the default AI model', description: "Back to the environment's LLM_PROVIDER." })
  @Delete()
  @Audited('ai_model.reset', { resourceType: 'ai_model' })
  reset() {
    return this.models.reset();
  }
}
