import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import type { Env } from '../config/env.schema.js';
import { WhatsAppTexts } from './whatsapp.texts.js';

/** A message from a student's WhatsApp, after linking, filtering and storing. */
export interface InboundMessageInput {
  /** The linked student's user id; null when the number isn't linked (the handler isn't called then today). */
  studentId: string | null;
  /** The number (international digits) or `lid:<id>`. */
  waId: string;
  text: string;
  /** Present when the student sent a file SIA kept (in the documents bucket). */
  media?: { objectKey: string; contentType: string; size: number };
  /** Our `whatsapp_messages` record id. */
  messageId: string;
}

export interface InboundMessageResult {
  /** Texts to send back, in order. Empty: no reply. */
  replies: string[];
}

/**
 * Who answers a student's WhatsApp message. Bind another implementation to this token to
 * change the answer: the AI agent (conversations, LangGraph; plan §5.2) replaces the default.
 * Implementations may take time (the webhook has already answered) and may throw: the message
 * is then marked `failed` and nothing is sent.
 */
export abstract class InboundMessageHandler {
  abstract handle(input: InboundMessageInput): Promise<InboundMessageResult>;
}

/**
 * Token under which another module (the AI agent, src/agent) provides its handler. Looked up
 * at call time, so this module doesn't depend on the agent and a process without it (or a
 * test app that leaves it out) keeps the acknowledgement.
 */
export const INBOUND_MESSAGE_AGENT = 'INBOUND_MESSAGE_AGENT';

/** Without the agent: a fixed, safe bilingual acknowledgement pointing to the web app. */
@Injectable()
export class AcknowledgeInboundMessageHandler extends InboundMessageHandler {
  private readonly webAppUrl?: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.webAppUrl = config.get('WEB_APP_URL', { infer: true });
  }

  handle(): Promise<InboundMessageResult> {
    return Promise.resolve({ replies: [WhatsAppTexts.acknowledgement(this.webAppUrl)] });
  }
}

/** The bound handler: the agent when one is provided in the process, else the acknowledgement. */
@Injectable()
export class DelegatingInboundMessageHandler extends InboundMessageHandler {
  private agent: InboundMessageHandler | null | undefined;

  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly fallback: AcknowledgeInboundMessageHandler,
  ) {
    super();
  }

  handle(input: InboundMessageInput): Promise<InboundMessageResult> {
    if (this.agent === undefined) {
      try {
        this.agent = this.moduleRef.get<InboundMessageHandler>(INBOUND_MESSAGE_AGENT, { strict: false });
      } catch {
        this.agent = null;
      }
    }
    return (this.agent ?? this.fallback).handle(input);
  }
}
