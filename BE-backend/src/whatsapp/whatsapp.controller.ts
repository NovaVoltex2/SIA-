import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiExcludeEndpoint,
  ApiForbiddenResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { User } from '../users/user.types.js';
import { WhatsAppLinkService } from './whatsapp-link.service.js';
import { WhatsAppWebhookService } from './whatsapp-webhook.service.js';
import { WhatsAppPolicy } from './whatsapp.policy.js';
import { LINK_CODE_TTL_MS } from './whatsapp.types.js';
import { WuzapiSignatureGuard } from './wuzapi/wuzapi-signature.guard.js';

/**
 * Receives WuzAPI's events. Public (WuzAPI has no account) but signed: `WuzapiSignatureGuard`.
 * Not rate limited by the app: one gateway sends every student's messages, and a 429 would lose
 * them after WuzAPI's retries; Cloudflare's rate limit on /webhooks covers floods (plan §8
 * Phase 5), and unsigned requests are refused before any work. The body is parsed by
 * `rawJsonBody` (app.setup.ts) so the exact bytes are kept for the signature.
 */
@ApiTags('webhooks')
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  constructor(private readonly webhook: WhatsAppWebhookService) {}

  @Public()
  @SkipThrottle()
  @UseGuards(WuzapiSignatureGuard)
  @Post()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async receive(@Body() body: unknown) {
    return { status: await this.webhook.receive(body) };
  }
}

/** The signed-in student's WhatsApp link. */
@ApiTags('whatsapp')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a student' })
@Controller('me/whatsapp')
export class MyWhatsAppController {
  constructor(private readonly links: WhatsAppLinkService) {}

  /**
   * A 6-digit code, valid 10 minutes and once, to send from WhatsApp as `LINK <code>`.
   * Asking again replaces the previous code.
   */
  @Can(WhatsAppPolicy, 'link')
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Post('link-code')
  @ApiCreatedResponse({ description: '{ code, expiresAt, expiresInSeconds, instructions }' })
  @ApiTooManyRequestsResponse({ description: 'More than 5 codes in 10 minutes' })
  async linkCode(@CurrentUser() user: User) {
    const { code, expiresAt } = await this.links.issueCode(user.id);
    return {
      code,
      expiresAt,
      expiresInSeconds: LINK_CODE_TTL_MS / 1000,
      instructions: {
        en: `Send "LINK ${code}" to SIA on WhatsApp within 10 minutes.`,
        fr: `Envoyez « LIER ${code} » à SIA sur WhatsApp dans les 10 minutes.`,
      },
    };
  }
}
