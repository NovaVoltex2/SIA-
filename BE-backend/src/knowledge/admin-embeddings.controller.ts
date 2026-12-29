import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AiModelPolicy } from '../ai/ai-model.policy.js';
import { providerNameSchema } from '../ai/ai.schemas.js';
import { MAX_DIMENSIONS } from '../ai/compatibility.js';
import { Audited } from '../audit/audited.decorator.js';
import type { User } from '../users/user.types.js';
import { EmbeddingSpacesService } from './embedding-spaces.service.js';

const reindexSchema = z.strictObject({
  provider: providerNameSchema,
  model: z.string().trim().min(1).max(200),
  dimensions: z.number().int().min(8).max(MAX_DIMENSIONS),
  /** Score from which a passage counts as relevant. Tune with `pnpm run eval:rag`. */
  minScore: z.number().min(0).max(1).optional(),
});
type ReindexBody = z.infer<typeof reindexSchema>;
const spaceSchema = z.strictObject({ space: z.string().min(1).max(300) });
type SpaceBody = z.infer<typeof spaceSchema>;

const spaceMeta = ({ body }: { body: unknown }) => ({ space: (body as SpaceBody).space });

/** Changing the embedding model: prepare the new one, switch when it is complete, then clean up. */
@ApiTags('admin: AI embeddings')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a super_admin' })
@Can(AiModelPolicy, 'manage')
@Controller('admin/ai/embeddings')
export class AdminEmbeddingsController {
  constructor(private readonly spaces: EmbeddingSpacesService) {}

  @ApiOperation({
    summary: 'See the embedding models of the knowledge base',
    description: 'The model document search uses, and any other prepared or kept, with how many chunks each still misses.',
  })
  @Get()
  status() {
    return this.spaces.status();
  }

  @ApiOperation({
    summary: 'Prepare another embedding model',
    description: 'Embeds every stored chunk again with this model, in the background. Search keeps using the present one. Calling it again resumes.',
  })
  @ApiConflictResponse({ description: 'Not configured, not available, or the wrong vector size' })
  @HttpCode(202)
  @Post('reindex')
  @Audited('ai_embeddings.reindex_started', {
    resourceType: 'ai_embeddings',
    meta: ({ body }) => {
      const { provider, model, dimensions } = body as ReindexBody;
      return { provider, model, dimensions };
    },
  })
  reindex(@CurrentUser() user: User, @Body({ schema: reindexSchema }) input: ReindexBody) {
    return this.spaces.reindex(input, user.id);
  }

  @ApiOperation({
    summary: 'Switch to a prepared embedding model',
    description: 'Document search uses it from now on. Refused until every chunk has its vector. The earlier model is kept complete, to go back to.',
  })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'Chunks still missing, or the index still building' })
  @HttpCode(200)
  @Post('activate')
  @Audited('ai_embeddings.activated', { resourceType: 'ai_embeddings', meta: spaceMeta })
  activate(@CurrentUser() user: User, @Body({ schema: spaceSchema }) { space }: SpaceBody) {
    return this.spaces.activate(space, user.id);
  }

  @ApiOperation({
    summary: 'Discard an embedding model',
    description: "Deletes its vectors for good and stops maintaining them. The model in use can't be discarded.",
  })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'It is the one in use' })
  @HttpCode(200)
  @Post('discard')
  @Audited('ai_embeddings.discarded', { resourceType: 'ai_embeddings', meta: spaceMeta })
  discard(@Body({ schema: spaceSchema }) { space }: SpaceBody) {
    return this.spaces.discard(space);
  }
}
