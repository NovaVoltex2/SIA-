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
import { Audited } from '../audit/audited.decorator.js';
import type { User } from '../users/user.types.js';
import { AiModelPolicy } from './ai-model.policy.js';
import { LLM_PROVIDERS } from './llm.types.js';
import { ModelSwitchService } from './model-switch.service.js';

const aiModelSchema = z.strictObject({ provider: z.enum(LLM_PROVIDERS) });
type AiModelInput = z.infer<typeof aiModelSchema>;

/** The chat model in use, switchable without a restart. Model names come from the environment. */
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
    description: "Switches the chat model for every instance (within seconds). Embeddings don't change.",
  })
  @Put()
  @ApiConflictResponse({ description: 'Provider not allowed here, Ollama unreachable or model not downloaded' })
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
