import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { FollowUpsModule } from '../follow-ups/follow-ups.module.js';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { NetworkModule } from '../network/network.module.js';
import { ResponseModule } from '../response/response.module.js';
import { UsersModule } from '../users/users.module.js';
import { INBOUND_MESSAGE_AGENT } from '../whatsapp/inbound-message.handler.js';
import { AgentInboundMessageHandler } from './agent-inbound.handler.js';
import { AgentToolsService } from './agent-tools.service.js';
import { agentCheckpointerProvider } from './agent.checkpointer.js';
import { AgentService } from './agent.service.js';
import { AssistantApprovalsController } from './assistant-approvals.controller.js';
import { ChatController } from './chat.controller.js';

/**
 * The assistant (LangGraph) and its routes: student web chat and staff approval of drafts.
 * Also answers WhatsApp (in the worker, where `whatsapp.inbound` jobs run).
 */
@Module({
  imports: [ConversationsModule, FollowUpsModule, KnowledgeModule, NetworkModule, ResponseModule, UsersModule],
  controllers: [ChatController, AssistantApprovalsController],
  providers: [
    agentCheckpointerProvider,
    AgentToolsService,
    AgentService,
    // WhatsApp messages from linked students (src/whatsapp delegates to this token).
    { provide: INBOUND_MESSAGE_AGENT, useClass: AgentInboundMessageHandler },
  ],
  exports: [AgentService],
})
export class AgentModule {}
