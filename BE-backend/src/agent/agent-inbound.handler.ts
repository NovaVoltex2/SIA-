import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { hasAnyRole } from '../users/user.types.js';
import { UsersRepository } from '../users/users.repository.js';
import {
  InboundMessageHandler,
  type InboundMessageInput,
  type InboundMessageResult,
} from '../whatsapp/inbound-message.handler.js';
import { WhatsAppTexts } from '../whatsapp/whatsapp.texts.js';
import { AgentService } from './agent.service.js';

/**
 * WhatsApp messages from linked students go to the assistant, in the student's single WhatsApp
 * conversation (channel `whatsapp`). Provided as INBOUND_MESSAGE_AGENT; the WhatsApp module's
 * handler delegates here when AgentModule is loaded (API and worker).
 */
@Injectable()
export class AgentInboundMessageHandler extends InboundMessageHandler {
  private readonly webAppUrl?: string;

  constructor(
    private readonly agent: AgentService,
    private readonly users: UsersRepository,
    config: ConfigService<Env, true>,
  ) {
    super();
    this.webAppUrl = config.get('WEB_APP_URL', { infer: true });
  }

  async handle(input: InboundMessageInput): Promise<InboundMessageResult> {
    const user = input.studentId ? await this.users.findById(input.studentId) : null;
    // Media alone (no text) isn't something the assistant can read yet.
    if (!user || !hasAnyRole(user, ['student']) || user.status !== 'active' || !input.text.trim()) {
      return { replies: [WhatsAppTexts.acknowledgement(this.webAppUrl)] };
    }
    return { replies: await this.agent.channelMessage(user, 'whatsapp', input.text.slice(0, 4000)) };
  }
}
