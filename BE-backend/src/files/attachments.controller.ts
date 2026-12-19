import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { requestRef } from '../response/response.schemas.js';
import { objectId } from '../users/users.schemas.js';
import { AttachmentsService } from './attachments.service.js';
import { FilesPolicy } from './files.policy.js';
import { uploadUrlSchema, type UploadUrlInput } from './files.schemas.js';

/** The student's attachments on their own requests. */
@ApiTags('requests (student)')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a student' })
@ApiNotFoundResponse({ description: 'No such request or attachment of yours' })
@Can(FilesPolicy, 'attach')
@Controller('requests/:ref/attachments')
export class StudentAttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  /**
   * Step 1: declares the file and gets a presigned `PUT` URL. Send the file there with exactly
   * the returned `headers`; S3 refuses another type or size. Then confirm.
   */
  @Post('upload-url')
  @ApiCreatedResponse({ description: 'The pending attachment and the upload to perform' })
  @ApiBadRequestResponse({ description: 'Type not allowed, file empty or too large' })
  @ApiConflictResponse({ description: 'Request finished, or too many attachments' })
  uploadUrl(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: uploadUrlSchema }) body: UploadUrlInput,
  ) {
    return this.attachments.createUploadUrl(ref, body);
  }

  /** Step 2: after the upload, checks the file and makes it available. */
  @Post(':id/confirm')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'Not uploaded yet, request finished, or attachment not pending' })
  @ApiUnprocessableEntityResponse({ description: 'The file did not match what was declared; it was deleted' })
  confirm(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('id', { schema: objectId }) id: string,
  ) {
    return this.attachments.confirm(ref, id);
  }

  @Get()
  list(@Param('ref', { schema: requestRef }) ref: string) {
    return this.attachments.list('student', ref);
  }

  /** A download link valid for a few minutes. */
  @Get(':id/download-url')
  downloadUrl(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('id', { schema: objectId }) id: string,
  ) {
    return this.attachments.downloadUrl('student', ref, id);
  }

  /** While the request is open. */
  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Deleted, with its file' })
  @ApiConflictResponse({ description: 'The request is finished' })
  remove(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('id', { schema: objectId }) id: string,
  ) {
    return this.attachments.remove(ref, id);
  }
}

/** A case's documents, for the provider it was referred to, when the student shared them. */
@ApiTags('portal: referrals')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not staff of a provider' })
@ApiNotFoundResponse({
  description: 'No such case for your provider, or the student did not consent to share documents',
})
@Can(FilesPolicy, 'portal')
@Controller('portal/requests/:ref/attachments')
export class PortalAttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get()
  list(@Param('ref', { schema: requestRef }) ref: string) {
    return this.attachments.list('provider', ref);
  }

  @Get(':id/download-url')
  downloadUrl(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('id', { schema: objectId }) id: string,
  ) {
    return this.attachments.downloadUrl('provider', ref, id);
  }
}

/** Every request's documents, for admins and rights officers. */
@ApiTags('triage')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin or rights officer' })
@ApiNotFoundResponse({ description: 'No such request or attachment' })
@Can(FilesPolicy, 'triage')
@Controller('triage/requests/:ref/attachments')
export class TriageAttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get()
  list(@Param('ref', { schema: requestRef }) ref: string) {
    return this.attachments.list('triage', ref);
  }

  @Get(':id/download-url')
  downloadUrl(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('id', { schema: objectId }) id: string,
  ) {
    return this.attachments.downloadUrl('triage', ref, id);
  }
}
