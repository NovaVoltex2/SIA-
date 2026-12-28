import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { StorageModule } from '@nestjs/storage';
import type { Env } from '../config/env.schema.js';
import { ResponseModule } from '../response/response.module.js';
import { AttachmentEntity, AttachmentSchema } from './attachment.schema.js';
import {
  PortalAttachmentsController,
  StudentAttachmentsController,
  TriageAttachmentsController,
} from './attachments.controller.js';
import { AttachmentsRepository } from './attachments.repository.js';
import { AttachmentsService } from './attachments.service.js';
import { createDocumentsDisk, DOCUMENTS_DISK } from './documents.disk.js';
import { FilesPolicy } from './files.policy.js';
import { PendingUploadsCleanup } from './pending-uploads.cleanup.js';

/**
 * Files: attachments on assistance requests, in the private documents bucket. Registers the
 * `documents` disk (global, so later modules such as knowledge can `@InjectDisk('documents')`).
 */
@Module({
  imports: [
    StorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        default: DOCUMENTS_DISK,
        disks: { [DOCUMENTS_DISK]: createDocumentsDisk(config) },
      }),
    }),
    MongooseModule.forFeature([{ name: AttachmentEntity.name, schema: AttachmentSchema }]),
    ResponseModule,
  ],
  controllers: [StudentAttachmentsController, PortalAttachmentsController, TriageAttachmentsController],
  providers: [AttachmentsRepository, AttachmentsService, FilesPolicy, PendingUploadsCleanup],
  exports: [AttachmentsRepository, PendingUploadsCleanup],
})
export class FilesModule {}
