import { Body, Controller, Delete, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExcludeEndpoint,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Audited } from '../audit/audited.decorator.js';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { User } from '../users/user.types.js';
import { WhatsAppAdminService } from './whatsapp-admin.service.js';
import { WhatsAppChannel } from './whatsapp.channel.js';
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
  constructor(
    private readonly links: WhatsAppLinkService,
    private readonly channel: WhatsAppChannel,
  ) {}

  @Can(WhatsAppPolicy, 'link')
  @ApiOperation({
    summary: 'Check whether your WhatsApp is linked',
    description: "Whether a number is linked (never which one), and whether SIA's WhatsApp is set up at all.",
  })
  @Get()
  @ApiOkResponse({ description: '{ linked, available }' })
  async status(@CurrentUser() user: User) {
    return { linked: await this.links.isLinked(user.id), available: this.channel.enabled };
  }

  @Can(WhatsAppPolicy, 'link')
  @ApiOperation({
    summary: 'Unlink your WhatsApp number',
    description:
      'SIA no longer answers the number as you, and WhatsApp notifications stop. Your requests and ' +
      'conversations stay. 204 whether or not one was linked.',
  })
  @Delete()
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'No number is linked any more' })
  async unlink(@CurrentUser() user: User): Promise<void> {
    await this.links.unlink(user.id);
  }

  @Can(WhatsAppPolicy, 'link')
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @ApiOperation({
    summary: 'Get a code to link your WhatsApp',
    description:
      'A 6-digit code, valid 10 minutes and once, to send from WhatsApp as `LINK <code>`. Asking again ' +
      'replaces the previous code.',
  })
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

const SESSION = { resourceType: 'whatsapp_session' } as const;

/**
 * Re-pairing SIA's WhatsApp number from the admin portal (plan §7), for admins and super
 * admins: check the status, connect the gateway, fetch the QR and scan it from the SIA phone
 * (WhatsApp → Linked devices), or log the number out. 503 while the channel isn't configured
 * (the status answers `enabled: false` instead), 409 when the session isn't in the right state,
 * 502 when the gateway fails. Every call is audited.
 */
@ApiTags('admin: whatsapp')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin' })
@ApiServiceUnavailableResponse({ description: 'The WhatsApp channel is not configured' })
@ApiBadGatewayResponse({ description: 'The gateway refused or did not answer' })
@Can(WhatsAppPolicy, 'manage')
@Controller('admin/whatsapp')
export class AdminWhatsAppController {
  constructor(private readonly admin: WhatsAppAdminService) {}

  @ApiOperation({
    summary: "Check SIA's WhatsApp connection",
    description: 'Answers `enabled: false` when the channel is not configured.',
  })
  @Get('status')
  @ApiOkResponse({ description: '{ provider, enabled, reachable, connected, loggedIn }' })
  @Audited('whatsapp.status_viewed', SESSION)
  status() {
    return this.admin.status();
  }

  @ApiOperation({
    summary: "Connect SIA's WhatsApp gateway",
    description: 'Connects the gateway to WhatsApp (needed before a QR exists). Already connected is fine.',
  })
  @Post('connect')
  @HttpCode(200)
  @ApiOkResponse({ description: 'The status after connecting' })
  @Audited('whatsapp.session_connected', SESSION)
  connect() {
    return this.admin.connect();
  }

  @ApiOperation({
    summary: 'Get the QR code that pairs the phone',
    description:
      'The pairing QR as `{ image: "data:image/png;base64,…" }`, straight from the gateway and never ' +
      'cached (it pairs the number to whoever scans it). It changes every few seconds: poll it until ' +
      'the status says `loggedIn`.',
  })
  @Get('qr')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @ApiOkResponse({ description: '{ image } (a PNG data URL)' })
  @ApiConflictResponse({ description: 'Already paired, not connected, or no QR yet' })
  @Audited('whatsapp.qr_viewed', SESSION)
  qr() {
    return this.admin.qr();
  }

  @ApiOperation({
    summary: "Unpair SIA's WhatsApp number",
    description: 'Unpairs the number; WhatsApp stops working until it is paired again by QR.',
  })
  @Post('logout')
  @HttpCode(200)
  @ApiOkResponse({ description: 'The status after logging out' })
  @ApiConflictResponse({ description: 'The number is not paired or the gateway is not connected' })
  @Audited('whatsapp.session_logged_out', SESSION)
  logout() {
    return this.admin.logout();
  }
}
