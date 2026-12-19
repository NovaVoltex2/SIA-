import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  WhatsAppChannel,
  WhatsAppGatewayError,
  WhatsAppSessionStateError,
  type PairingQr,
} from './whatsapp.channel.js';

export interface WhatsAppStatusView {
  provider: string;
  /** False: WUZAPI_URL / WUZAPI_USER_TOKEN aren't set; nothing else applies. */
  enabled: boolean;
  /** False: the gateway didn't answer. */
  reachable: boolean;
  connected: boolean;
  loggedIn: boolean;
}

/**
 * Re-pairing SIA's WhatsApp number from the admin portal (plan §7): status, connect, the QR to
 * scan, logout. Gateway answers become HTTP errors here: disabled channel 503, wrong session
 * state 409, gateway failure 502. Never returns or logs the number.
 */
@Injectable()
export class WhatsAppAdminService {
  private readonly logger = new Logger('WhatsApp');

  constructor(private readonly channel: WhatsAppChannel) {}

  /** Answers even when disabled or unreachable, so the portal can show why. */
  async status(): Promise<WhatsAppStatusView> {
    const base = { provider: this.channel.provider, enabled: this.channel.enabled };
    if (!this.channel.enabled) return { ...base, reachable: false, connected: false, loggedIn: false };
    try {
      return { ...base, reachable: true, ...(await this.channel.sessionStatus()) };
    } catch (error) {
      this.logger.warn(`WhatsApp status check failed: ${(error as Error).message}`);
      return { ...base, reachable: false, connected: false, loggedIn: false };
    }
  }

  async connect(): Promise<WhatsAppStatusView> {
    await this.run(() => this.channel.connect());
    return this.status();
  }

  qr(): Promise<PairingQr> {
    return this.run(() => this.channel.pairingQr());
  }

  async logout(): Promise<WhatsAppStatusView> {
    await this.run(() => this.channel.logout());
    return this.status();
  }

  private async run<T>(action: () => Promise<T>): Promise<T> {
    if (!this.channel.enabled) {
      throw new ServiceUnavailableException(
        'The WhatsApp channel is not configured (set WUZAPI_URL and WUZAPI_USER_TOKEN)',
      );
    }
    try {
      return await action();
    } catch (error) {
      if (error instanceof WhatsAppSessionStateError) {
        throw new ConflictException(error.message);
      }
      if (error instanceof WhatsAppGatewayError) {
        this.logger.error(`WhatsApp admin action failed: ${error.message}`);
        throw new BadGatewayException('The WhatsApp gateway refused or did not answer');
      }
      throw error;
    }
  }
}
