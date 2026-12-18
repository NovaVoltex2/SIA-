import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NetworkModule } from '../network/network.module.js';
import { UsersModule } from '../users/users.module.js';
import { CaseRecordsRepository } from './case-records.repository.js';
import { CaseWorkflow } from './case-workflow.service.js';
import { PortalCasesController } from './portal-cases.controller.js';
import { PortalCasesService } from './portal-cases.service.js';
import { ReferralsRepository } from './referrals.repository.js';
import { RequestsRepository } from './requests.repository.js';
import { ResponsePolicy } from './response.policy.js';
import { ResponseStatsRepository } from './response-stats.repository.js';
import {
  CaseNoteEntity,
  CaseNoteSchema,
  ConsentEntity,
  ConsentSchema,
  MessageEntity,
  MessageSchema,
  ReferralEntity,
  ReferralSchema,
  RequestEntity,
  RequestSchema,
} from './response.schema.js';
import { StudentRequestsController } from './student-requests.controller.js';
import { StudentRequestsService } from './student-requests.service.js';
import { TriageController } from './triage.controller.js';
import { TriageService } from './triage.service.js';

/** SIA Response: requests, consent, referrals, case notes and messages. */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RequestEntity.name, schema: RequestSchema },
      { name: ReferralEntity.name, schema: ReferralSchema },
      { name: ConsentEntity.name, schema: ConsentSchema },
      { name: CaseNoteEntity.name, schema: CaseNoteSchema },
      { name: MessageEntity.name, schema: MessageSchema },
    ]),
    NetworkModule,
    UsersModule,
  ],
  controllers: [
    StudentRequestsController,
    TriageController,
    PortalCasesController,
  ],
  providers: [
    RequestsRepository,
    ReferralsRepository,
    CaseRecordsRepository,
    ResponseStatsRepository,
    CaseWorkflow,
    StudentRequestsService,
    TriageService,
    PortalCasesService,
    ResponsePolicy,
  ],
  // The assistant (Phase 3) creates requests and referrals through these, never the models.
  // Files reads consents (share_documents) through CaseRecordsRepository; Insights reads
  // aggregates (counts and durations, never content) through ResponseStatsRepository.
  exports: [
    CaseWorkflow,
    RequestsRepository,
    ReferralsRepository,
    CaseRecordsRepository,
    ResponseStatsRepository,
  ],
})
export class ResponseModule {}
