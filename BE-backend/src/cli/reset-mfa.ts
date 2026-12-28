/**
 * Turns two-step login off for one account, for when nobody can do it in the app: a super_admin
 * who lost both the phone and the recovery codes. Otherwise use `DELETE /admin/users/:id/mfa`.
 *
 *   SIA_ADMIN_EMAIL=owner@example.edu pnpm run admin:reset-mfa
 */
import { MfaService, TokenService } from '@nestjs/authentication';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { createLogger } from '../app.setup.js';
import { email as emailSchema } from '../auth/auth.schemas.js';
import { AuditService } from '../audit/audit.service.js';
import { UsersRepository } from '../users/users.repository.js';

const logger = new Logger('reset-mfa');

async function main() {
  const email = emailSchema.safeParse(process.env.SIA_ADMIN_EMAIL ?? '');
  if (!email.success) throw new Error('Set SIA_ADMIN_EMAIL to the email of the account');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: createLogger() });
  try {
    const user = (await app.get(UsersRepository).findCredentials(email.data))?.user;
    if (!user) throw new Error('No account with this email');
    await app.get(MfaService).disable(user.id);
    await app.get(TokenService).revokeAll(user.id);
    await app.get(AuditService).flush();
    logger.log('two-step login reset; the account is signed out everywhere', { id: user.id });
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
