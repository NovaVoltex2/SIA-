/**
 * Creates a super_admin account: the first one, or a recovery one.
 * Admins can only be created by a super_admin, so this is how the platform is bootstrapped.
 *
 *   SIA_ADMIN_EMAIL=owner@example.edu SIA_ADMIN_NAME="Platform Owner" pnpm run admin:create
 *
 * The password is asked for on the terminal (not echoed), or read from SIA_ADMIN_PASSWORD
 * when there is no terminal (CI, a one-off container task).
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { z } from 'zod';
import { AppModule } from '../app.module.js';
import { createLogger } from '../app.setup.js';
import { email as emailSchema, newPassword } from '../auth/auth.schemas.js';
import { CredentialsService } from '../auth/credentials.service.js';

const logger = new Logger('create-super-admin');

async function readPassword(): Promise<string> {
  if (process.env.SIA_ADMIN_PASSWORD) return process.env.SIA_ADMIN_PASSWORD;
  if (!stdin.isTTY) throw new Error('Set SIA_ADMIN_PASSWORD, or run in a terminal to type it');

  const rl = createInterface({ input: stdin, output: stdout, terminal: true });
  // Hide what is typed: echo nothing after the prompt.
  const output = rl as unknown as { _writeToOutput: (s: string) => void };
  let prompted = false;
  output._writeToOutput = (s: string) => {
    if (!prompted) {
      stdout.write(s);
      prompted = true;
    }
  };
  const password = await rl.question('Password (10+ characters): ');
  rl.close();
  stdout.write('\n');
  return password;
}

async function main() {
  const input = z
    .object({ email: emailSchema, displayName: z.string().trim().min(2).max(100), password: newPassword })
    .safeParse({
      email: process.env.SIA_ADMIN_EMAIL,
      displayName: process.env.SIA_ADMIN_NAME ?? 'Platform Owner',
      password: await readPassword(),
    });
  if (!input.success) {
    throw new Error(`Invalid input: ${input.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: createLogger() });
  try {
    const user = await app.get(CredentialsService).register({
      email: input.data.email,
      password: input.data.password,
      displayName: input.data.displayName,
      roles: ['super_admin'],
    });
    logger.log('super_admin created', { id: user.id, email: user.email });
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
