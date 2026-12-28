import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuthenticationEvents, type AuthenticationEvent } from '@nestjs/authentication';
import { AuthorizationEvents, type AuthorizationEvent } from '@nestjs/authorization';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Subscription } from 'rxjs';
import { RequestsRepository } from '../response/requests.repository.js';
import {
  ResponseEvents,
  type ResponseEventPayload,
  type StatusChangedPayload,
} from '../response/response.events.js';
import { FileEvents, type AttachmentEventPayload } from '../files/files.types.js';
import { FollowUpEvents, type FollowUpEventPayload } from '../follow-ups/follow-up.types.js';
import type { User } from '../users/user.types.js';
import {
  WhatsAppEvents,
  type WhatsAppLinkEventPayload,
  type WhatsAppMessageEventPayload,
} from '../whatsapp/whatsapp.types.js';
import { AuditService } from './audit.service.js';
import type { AuditInput, AuditMeta } from './audit.types.js';

type ResponseEventName = (typeof ResponseEvents)[keyof typeof ResponseEvents];

/**
 * Turns domain and security events into audit entries: every request and referral status move,
 * consent, case note and message (ids only, as the events carry), sign-ins and sign-outs, and
 * every authorization denial. Listeners run inside the request, so entries get its ip and id.
 */
@Injectable()
export class AuditEventsListener implements OnModuleInit, OnModuleDestroy {
  private readonly subscriptions: Subscription[] = [];
  private readonly listeners: [string, (payload: any) => void][] = [];

  constructor(
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly requests: RequestsRepository,
    private readonly authentication: AuthenticationEvents,
    private readonly authorization: AuthorizationEvents,
  ) {}

  onModuleInit() {
    for (const name of Object.values(ResponseEvents)) {
      const listener =
        name === ResponseEvents.requestStatusChanged || name === ResponseEvents.referralStatusChanged
          ? (payload: StatusChangedPayload) =>
              void this.audit.recordAfter(() => this.statusEntry(name, payload))
          : (payload: ResponseEventPayload) => void this.audit.record(responseEntry(name, payload));
      this.events.on(name, listener);
      this.listeners.push([name, listener]);
    }
    for (const name of Object.values(FileEvents)) {
      const listener = (payload: AttachmentEventPayload) => void this.audit.record(attachmentEntry(name, payload));
      this.events.on(name, listener);
      this.listeners.push([name, listener]);
    }
    for (const name of Object.values(FollowUpEvents)) {
      const listener = (payload: FollowUpEventPayload) => void this.audit.record(followUpEntry(name, payload));
      this.events.on(name, listener);
      this.listeners.push([name, listener]);
    }
    for (const name of Object.values(WhatsAppEvents)) {
      const listener = (payload: WhatsAppMessageEventPayload & WhatsAppLinkEventPayload) =>
        void this.audit.record(whatsappEntry(name, payload));
      this.events.on(name, listener);
      this.listeners.push([name, listener]);
    }
    this.subscriptions.push(
      this.authentication.events$.subscribe((event) => {
        const entry = authenticationEntry(event);
        if (entry) void this.audit.record(entry);
      }),
      this.authorization.events$.subscribe((event) => {
        const entry = authorizationEntry(event);
        if (entry) void this.audit.record(entry);
      }),
    );
  }

  onModuleDestroy() {
    for (const subscription of this.subscriptions) subscription.unsubscribe();
    for (const [name, listener] of this.listeners) this.events.off(name, listener);
  }

  private async statusEntry(name: ResponseEventName, payload: StatusChangedPayload): Promise<AuditInput> {
    const isRequest = name === ResponseEvents.requestStatusChanged;
    // A referral's event has no ref: one lookup, so the case's trail stays one query.
    const caseRef = payload.ref ?? (await this.caseRefOf(payload.requestId));
    return {
      action: name,
      actorId: payload.actorId,
      resourceType: isRequest ? 'assistance_request' : 'referral',
      resourceId: isRequest ? (payload.ref ?? payload.id) : payload.id,
      ...(caseRef && { caseRef }),
      meta: { from: payload.from, to: payload.to },
    };
  }

  private async caseRefOf(requestId: string): Promise<string | undefined> {
    try {
      return (await this.requests.findById(requestId))?.ref;
    } catch {
      return undefined;
    }
  }
}

/** Which record a response event is about, and the few ids worth keeping. */
export function responseEntry(name: ResponseEventName, payload: ResponseEventPayload): AuditInput {
  const meta: AuditMeta = {};
  if (payload.referralId) meta.referralId = payload.referralId;
  if (payload.providerId) meta.providerId = payload.providerId;
  if (payload.urgency) meta.urgency = payload.urgency;
  if (payload.changed) meta.changed = payload.changed;

  const [resourceType, resourceId] = name.startsWith('consent.')
    ? ['consent', payload.consentId]
    : name.startsWith('case_note.')
      ? ['case_note', payload.noteId]
      : name.startsWith('referral.')
        ? ['referral', payload.referralId]
        : ['assistance_request', payload.ref];

  return {
    action: name,
    actorId: payload.actorId,
    resourceType,
    ...(resourceId && { resourceId }),
    caseRef: payload.ref,
    meta,
  };
}

/** Sign-ins, sign-outs and token theft; addresses and error objects stay out of the log. */
export function authenticationEntry(event: AuthenticationEvent): AuditInput | null {
  const session = { resourceType: 'session' } as const;
  switch (event.type) {
    case 'sign-in':
      return {
        action: 'auth.signed_in',
        actorId: event.userId,
        ...session,
        ...(event.tokenFamilyId && { resourceId: event.tokenFamilyId }),
        meta: { ...(event.method && { method: event.method }), ...(event.mfa && { mfa: event.mfa }) },
      };
    case 'sign-out':
      return {
        action: 'auth.signed_out',
        actorId: event.userId,
        ...session,
        ...(event.tokenFamilyId && { resourceId: event.tokenFamilyId }),
        ...(event.everywhere && { meta: { everywhere: true } }),
      };
    case 'refresh-token-reused':
      return {
        action: 'auth.refresh_token_reused',
        outcome: 'denied',
        actorId: event.userId,
        ...session,
        resourceId: event.tokenFamilyId,
      };
    case 'mfa-verified':
    case 'mfa-enabled':
    case 'mfa-disabled':
    case 'recovery-codes-generated':
    case 'password-reset':
    case 'email-verified':
      return {
        action: `auth.${event.type.replace(/-/g, '_')}`,
        actorId: event.userId,
        resourceType: 'user',
        resourceId: event.userId,
      };
    case 'mfa-failed':
      return {
        action: 'auth.mfa_failed',
        outcome: 'failure',
        actorId: event.userId,
        resourceType: 'user',
        resourceId: event.userId,
        meta: { failures: event.failures, locked: event.locked },
      };
    case 'password-reset-requested':
      // Unknown addresses (no userId) are not recorded: the address itself is personal data.
      return event.userId
        ? {
            action: 'auth.password_reset_requested',
            actorId: null,
            resourceType: 'user',
            resourceId: event.userId,
          }
        : null;
    default:
      return null;
  }
}

/**
 * A 403 from `@Can()` or `authorize()`: who, and which check refused them. 401s (no user) are
 * left to the logs and rate limits: they have no actor and would let anyone fill the collection.
 */
export function authorizationEntry(event: AuthorizationEvent): AuditInput | null {
  if (event.reason !== 'forbidden') return null;
  const user = event.user as Pick<User, 'id' | 'roles'> | null;
  return {
    action: 'access.denied',
    outcome: 'denied',
    actorId: user?.id ?? null,
    actorRoles: user?.roles ? [...user.roles] : [],
    meta: {
      policy: event.policy,
      ability: event.ability,
      ...(event.handler && { handler: event.handler }),
    },
  };
}

/**
 * Attachment uploads, rejections, deletions, downloads and expiries (ids only, like the events).
 * Expiry is the worker's cleanup: actor `system`.
 */
export function attachmentEntry(name: string, payload: AttachmentEventPayload): AuditInput {
  return {
    action: name,
    outcome: name === FileEvents.attachmentRejected ? 'failure' : 'success',
    actorId: payload.actorId,
    ...(payload.actorId === 'system' && { actorRoles: [] }),
    resourceType: 'attachment',
    resourceId: payload.attachmentId,
    caseRef: payload.ref,
  };
}

/**
 * Follow-ups scheduled, sent, cancelled or failed (src/follow-ups): ids, the type and the fixed
 * outcome code only, never the staff note. Automatic ones are credited to `system` or `agent`.
 */
export function followUpEntry(name: string, payload: FollowUpEventPayload): AuditInput {
  const automatic = payload.actorId === 'system' || payload.actorId === 'agent';
  return {
    action: name,
    outcome: name === FollowUpEvents.failed ? 'failure' : 'success',
    actorId: payload.actorId,
    ...(automatic && { actorRoles: [] }),
    resourceType: 'follow_up',
    resourceId: payload.followUpId,
    caseRef: payload.ref,
    meta: {
      type: payload.type,
      ...(payload.referralId && { referralId: payload.referralId }),
      ...(payload.outcome && { outcome: payload.outcome }),
    },
  };
}

/**
 * WhatsApp messages in and out, number links and the session state (src/whatsapp). Ids and
 * fixed words only: never the text, the phone number or the link code. Inbound messages and
 * failed links have no signed-in actor (`system`: the gateway); a link is credited to the
 * student who proved the code.
 */
export function whatsappEntry(
  name: string,
  payload: Partial<WhatsAppMessageEventPayload & WhatsAppLinkEventPayload>,
): AuditInput {
  switch (name) {
    case WhatsAppEvents.messageReceived:
    case WhatsAppEvents.messageSent:
    case WhatsAppEvents.sendFailed:
      return {
        action: name,
        outcome: name === WhatsAppEvents.sendFailed ? 'failure' : 'success',
        actorId: 'system',
        actorRoles: [],
        resourceType: 'whatsapp_message',
        ...(payload.messageId && { resourceId: payload.messageId }),
        meta: {
          ...(payload.studentId && { studentId: payload.studentId }),
          ...(payload.kind && { kind: payload.kind }),
          ...(payload.hasMedia !== undefined && { hasMedia: payload.hasMedia }),
        },
      };
    case WhatsAppEvents.numberLinked:
    case WhatsAppEvents.numberUnlinked:
    case WhatsAppEvents.linkCodeIssued:
      return {
        action: name,
        actorId: payload.userId ?? null,
        resourceType: 'user',
        ...(payload.userId && { resourceId: payload.userId }),
      };
    case WhatsAppEvents.linkFailed:
      return {
        action: name,
        outcome: 'failure',
        actorId: 'system',
        actorRoles: [],
        resourceType: 'user',
        ...(payload.reason && { meta: { reason: payload.reason } }),
      };
    case WhatsAppEvents.sessionRestored:
      return { action: name, actorId: 'system', actorRoles: [], resourceType: 'whatsapp_session' };
    default:
      // whatsapp.session_lost
      return { action: name, outcome: 'failure', actorId: 'system', actorRoles: [], resourceType: 'whatsapp_session' };
  }
}
