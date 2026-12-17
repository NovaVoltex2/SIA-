import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  HealthCheck,
  HealthCheckService,
  MongooseHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';

/** Probes for App Runner / load balancers. Outside /api/v1 and never rate limited. */
@ApiTags('health')
@Public()
@SkipThrottle()
@Controller({ version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly mongoose: MongooseHealthIndicator,
  ) {}

  /** Liveness: the process is up. Touches no dependency (a restart doesn't fix a database). */
  @Get('health')
  @ApiOkResponse({ description: 'The process is running' })
  live() {
    return { status: 'ok' };
  }

  /** Readiness: the app can serve requests (MongoDB answers). 503 while shutting down. */
  @Get('ready')
  @HealthCheck()
  @ApiOkResponse({ description: 'All dependencies are up' })
  @ApiServiceUnavailableResponse({ description: 'A dependency is down, or the app is shutting down' })
  ready() {
    return this.health.check([
      () => this.mongoose.pingCheck('database', { timeout: 1_500 }),
    ]);
  }
}
