import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { NetworkModule } from '../network/network.module.js';
import { ResponseModule } from '../response/response.module.js';
import { AgentToolsService } from './agent-tools.service.js';
import { agentCheckpointerProvider } from './agent.checkpointer.js';
import { AgentService } from './agent.service.js';
import { AssistantApprovalsController } from './assistant-approvals.controller.js';
import { ChatController } from './chat.controller.js';

/** The assistant (LangGraph) and its routes: student web chat and staff approval of drafts. */
@Module({
  imports: [ConversationsModule, KnowledgeModule, NetworkModule, ResponseModule],
  controllers: [ChatController, AssistantApprovalsController],
  providers: [agentCheckpointerProvider, AgentToolsService, AgentService],
  exports: [AgentService],
})
export class AgentModule {}
