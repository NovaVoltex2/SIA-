import {
  Body,
  Controller,
  Get,
  HttpCode,
  type MessageEvent,
  Param,
  Post,
  Put,
  Query,
  Sse,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { from, interval, map, merge, type Observable, startWith, switchMap, takeUntil, timer } from 'rxjs';
import type { Env } from '../config/env.schema.js';
import { objectId } from '../users/users.schemas.js';
import type { User } from '../users/user.types.js';
import { NotificationStream } from './notification-stream.service.js';
import { NotificationsService } from './notifications.service.js';
import { inboxQuerySchema, prefsSchema, type InboxQuery, type PrefsInput } from './notifications.schemas.js';
import { toNotificationView, toPrefsView } from './notifications.views.js';

/** Keep-alive for proxies that close idle connections (App Runner, Cloudflare). */
const PING_EVERY_MS = 25_000;

/**
 * The signed-in user's own notifications: every query is scoped to `user.id`, so another
 * user's notification is a 404. Any signed-in account has an inbox.
 */
@ApiTags('notifications')
@ApiBearerAuth()
@Can.Anyone()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly stream: NotificationStream,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @ApiOperation({
    summary: 'List your notifications',
    description: 'In-app notifications, newest first. `?unread=true` for unread only; page with `cursor`.',
  })
  @Get()
  async list(@CurrentUser() user: User, @Query({ schema: inboxQuerySchema }) query: InboxQuery) {
    const [page, prefs] = await Promise.all([
      this.notifications.listInbox(user.id, query),
      this.notifications.getPrefs(user.id),
    ]);
    return {
      items: page.items.map((item) => toNotificationView(item, prefs.language)),
      nextCursor: page.nextCursor,
    };
  }

  @ApiOperation({ summary: 'Count your unread notifications' })
  @Get('unread-count')
  @ApiOkResponse({ description: '{ count }' })
  async unreadCount(@CurrentUser() user: User) {
    return { count: await this.notifications.unreadCount(user.id) };
  }

  @ApiOperation({
    summary: 'Receive notifications live',
    description:
      'Live notifications as Server-Sent Events: `ready` once connected, `notification` for each new ' +
      'in-app notification (same shape as the list items), `ping` every 25 s. Authentication is the ' +
      "usual `Authorization: Bearer` header, so the browser's `EventSource` (which can't send headers) " +
      "won't do: read it with `fetch()` and a stream reader, e.g. `@microsoft/fetch-event-source`. The " +
      "stream ends when the access token's lifetime is up (`AUTH_ACCESS_TOKEN_TTL`), so a disabled " +
      'account stops receiving: reconnect with a fresh token, then refetch the list (events while ' +
      "disconnected aren't replayed).",
  })
  @Sse('stream')
  live(@CurrentUser() user: User): Observable<MessageEvent> {
    const lifetime = durationMs(this.config.get('AUTH_ACCESS_TOKEN_TTL', { infer: true }));
    return from(this.notifications.getPrefs(user.id)).pipe(
      switchMap((prefs) =>
        merge(
          this.stream.forUser(user.id).pipe(
            map((notification): MessageEvent => ({
              type: 'notification',
              id: notification.id,
              data: toNotificationView(notification, prefs.language),
            })),
          ),
          interval(PING_EVERY_MS).pipe(map((): MessageEvent => ({ type: 'ping', data: {} }))),
        ).pipe(startWith<MessageEvent>({ type: 'ready', data: {} })),
      ),
      takeUntil(merge(timer(lifetime), this.stream.closing)),
    );
  }

  @ApiOperation({ summary: 'Get your notification preferences' })
  @Get('preferences')
  async getPreferences(@CurrentUser() user: User) {
    return toPrefsView(await this.notifications.getPrefs(user.id));
  }

  @ApiOperation({
    summary: 'Set your notification preferences',
    description: 'Replaces the preferences. In-app is always on; critical alerts ignore quiet hours.',
  })
  @Put('preferences')
  async putPreferences(@CurrentUser() user: User, @Body({ schema: prefsSchema }) body: PrefsInput) {
    const saved = await this.notifications.savePrefs({
      userId: user.id,
      language: body.language,
      defaultChannels: body.defaultChannels,
      events: body.events,
      ...(body.quietHours && { quietHours: body.quietHours }),
      ...(body.phone && { phone: body.phone }),
    });
    return toPrefsView(saved);
  }

  @ApiOperation({ summary: 'Mark every notification as read' })
  @Post('read-all')
  @HttpCode(200)
  @ApiOkResponse({ description: '{ updated }: how many were marked read' })
  async readAll(@CurrentUser() user: User) {
    return { updated: await this.notifications.markAllRead(user.id) };
  }

  @ApiOperation({ summary: 'Mark a notification as read' })
  @Post(':id/read')
  @HttpCode(200)
  @ApiNotFoundResponse({ description: 'No such notification of yours' })
  async read(@CurrentUser() user: User, @Param('id', { schema: objectId }) id: string) {
    const [notification, prefs] = await Promise.all([
      this.notifications.markRead(user.id, id),
      this.notifications.getPrefs(user.id),
    ]);
    return toNotificationView(notification, prefs.language);
  }
}

/** `15m` → 900000 (the env schema guarantees the format). */
function durationMs(value: string) {
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[value.slice(-1)] ?? 60_000;
  return Number(value.slice(0, -1)) * unit;
}
