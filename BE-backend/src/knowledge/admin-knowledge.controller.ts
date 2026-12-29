import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Audited } from '../audit/audited.decorator.js';
import { objectId } from '../users/users.schemas.js';
import { KnowledgePolicy } from './knowledge.policy.js';
import {
  knowledgeListQuerySchema,
  knowledgeNewVersionSchema,
  knowledgeSearchSchema,
  knowledgeUpdateSchema,
  knowledgeUploadSchema,
  type KnowledgeListQuery,
  type KnowledgeNewVersionInput,
  type KnowledgeSearchInput,
  type KnowledgeUpdateInput,
  type KnowledgeUploadInput,
} from './knowledge.schemas.js';
import { KnowledgeService } from './knowledge.service.js';
import { RetrievalService } from './retrieval.service.js';

const RESOURCE = { resourceType: 'knowledge_document' } as const;

/** The knowledge base the assistant answers from: upload, ingest, publish (admins). */
@ApiTags('admin: knowledge')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin' })
@ApiNotFoundResponse({ description: 'No such document' })
@Can(KnowledgePolicy, 'manage')
@Controller('admin/knowledge')
export class AdminKnowledgeController {
  constructor(
    private readonly knowledge: KnowledgeService,
    private readonly retrieval: RetrievalService,
  ) {}

  @ApiOperation({
    summary: 'Start uploading a document',
    description: 'Step 1: declares the document and gets a presigned `PUT` URL. Then confirm.',
  })
  @Post('upload-url')
  @ApiCreatedResponse({ description: 'The pending document and the upload to perform' })
  @Audited('knowledge.created', { ...RESOURCE, idFromResult: 'id' })
  upload(@Body({ schema: knowledgeUploadSchema }) body: KnowledgeUploadInput) {
    return this.knowledge.createUploadUrl(body);
  }

  @ApiOperation({
    summary: 'Finish uploading a document',
    description:
      'Step 2: checks the uploaded file and queues its ingestion (status `uploaded` → `processing` → ' +
      '`ready`).',
  })
  @Post(':id/confirm')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'Not uploaded yet' })
  @ApiUnprocessableEntityResponse({ description: 'The file did not match what was declared; it was deleted' })
  @Audited('knowledge.uploaded', { ...RESOURCE, idParam: 'id' })
  confirm(@Param('id', { schema: objectId }) id: string) {
    return this.knowledge.confirm(id);
  }

  @ApiOperation({
    summary: 'Replace a document with a new version',
    description: 'A replacement file (new version); confirm it like the first one.',
  })
  @Post(':id/upload-url')
  @ApiConflictResponse({ description: 'The document is being processed' })
  @Audited('knowledge.version_created', { ...RESOURCE, idParam: 'id' })
  newVersion(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: knowledgeNewVersionSchema }) body: KnowledgeNewVersionInput,
  ) {
    return this.knowledge.createVersionUploadUrl(id, body);
  }

  @ApiOperation({ summary: 'List the knowledge documents' })
  @Get()
  list(@Query({ schema: knowledgeListQuerySchema }) query: KnowledgeListQuery) {
    return this.knowledge.list(query);
  }

  @ApiOperation({ summary: 'Get a knowledge document' })
  @Get(':id')
  get(@Param('id', { schema: objectId }) id: string) {
    return this.knowledge.view(id);
  }

  @ApiOperation({ summary: "Update a document's details" })
  @Patch(':id')
  @Audited('knowledge.updated', {
    ...RESOURCE,
    idParam: 'id',
    meta: ({ body }) => ({ fields: Object.keys((body as object | undefined) ?? {}) }),
  })
  update(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: knowledgeUpdateSchema }) body: KnowledgeUpdateInput,
  ) {
    return this.knowledge.update(id, body);
  }

  @ApiOperation({ summary: 'Publish a document', description: 'The assistant may now answer from it.' })
  @Post(':id/publish')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'Not ready' })
  @Audited('knowledge.published', { ...RESOURCE, idParam: 'id' })
  publish(@Param('id', { schema: objectId }) id: string) {
    return this.knowledge.publish(id);
  }

  @ApiOperation({ summary: 'Unpublish a document', description: 'The assistant stops answering from it.' })
  @Post(':id/unpublish')
  @HttpCode(200)
  @Audited('knowledge.unpublished', { ...RESOURCE, idParam: 'id' })
  unpublish(@Param('id', { schema: objectId }) id: string) {
    return this.knowledge.unpublish(id);
  }

  @ApiOperation({
    summary: 'Process a document again',
    description: 'After a failure, or a change of embedding model. The old content stays in use until it ends.',
  })
  @Post(':id/reingest')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'Pending or processing' })
  @Audited('knowledge.reingested', { ...RESOURCE, idParam: 'id' })
  reingest(@Param('id', { schema: objectId }) id: string) {
    return this.knowledge.reingest(id);
  }

  @ApiOperation({ summary: 'Delete a document', description: 'Permanently, with its file and its searchable content.' })
  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Deleted with its file and chunks' })
  @Audited('knowledge.deleted', { ...RESOURCE, idParam: 'id' })
  remove(@Param('id', { schema: objectId }) id: string) {
    return this.knowledge.remove(id);
  }

  @ApiOperation({
    summary: 'Test what a search finds',
    description: 'What retrieval finds for a query, with scores (to check documents and tune RAG_MIN_SCORE).',
  })
  @Post('search')
  @HttpCode(200)
  search(@Body({ schema: knowledgeSearchSchema }) body: KnowledgeSearchInput) {
    return this.retrieval.preview(body);
  }

  @ApiOperation({
    summary: 'Test the answer to a question',
    description: 'The grounded answer the assistant would give, with citations.',
  })
  @Post('answer')
  @HttpCode(200)
  answer(@Body({ schema: knowledgeSearchSchema }) body: KnowledgeSearchInput) {
    return this.retrieval.answer(body.query, {
      ...(body.institution && { institution: body.institution }),
      ...(body.language && { language: body.language }),
      k: body.k,
    });
  }
}
