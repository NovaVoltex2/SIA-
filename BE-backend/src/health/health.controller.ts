import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  HealthCheck,
  HealthCheckService,
  MongooseHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';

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

  @ApiOperation({
    summary: 'Check the app is running',
    description: "Liveness: the process is up. Touches no dependency (a restart doesn't fix a database).",
  })
  @Get('health')
  @ApiOkResponse({ description: 'The process is running' })
  live() {
    return { status: 'ok' };
  }

  @ApiOperation({
    summary: 'Check the app can serve requests',
    description: 'Readiness: the app can serve requests (MongoDB answers). 503 while shutting down.',
  })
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
