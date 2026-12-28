import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { isValidObjectId } from 'mongoose';
import { UsersRepository } from '../users/users.repository.js';
import type { User } from '../users/user.types.js';
import { currentAuditContext } from './audit-context.js';
import { AuditLogsRepository, type AuditLogQuery } from './audit-logs.repository.js';
import { sanitizeMeta, type AuditInput } from './audit.types.js';

/**
 * Writes the audit trail. `record()` never throws and never makes the caller wait for the
 * database: a failed write is logged (CloudWatch, Observe) and the caller's action goes on.
 * Pending writes are awaited at shutdown, and by `flush()` in tests.
 */
@Injectable()
export class AuditService implements OnApplicationShutdown {
  private readonly logger = new Logger(AuditService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly logs: AuditLogsRepository,
    private readonly users: UsersRepository,
    private readonly authentication: AuthenticationContext,
  ) {}

  /** Starts the write and returns at once; the returned promise resolves when it is stored (or failed). */
  record(input: AuditInput): Promise<void> {
    let write: Promise<void>;
    try {
      // Read the request-bound values (and the time) now: the write may finish after the request.
      const context = { ...currentAuditContext(), ...input.context };
      const signedIn = this.authentication.user as User | null;
      write = this.write({ ...input, at: input.at ?? new Date() }, context, signedIn);
    } catch (error) {
      write = Promise.resolve(this.fail(input.action, error));
    }
    this.pending.add(write);
    void write.finally(() => this.pending.delete(write));
    return write;
  }

  /**
   * For entries that need a lookup first: `build` runs in the caller's context (so the request's
   * ip and id are kept) and is awaited by `flush()`. Never rejects.
   */
  recordAfter(build: () => Promise<AuditInput>): Promise<void> {
    const write = (async () => {
      let input: AuditInput;
      try {
        input = await build();
      } catch (error) {
        this.fail('unknown', error);
        return;
      }
      await this.record(input);
    })();
    this.pending.add(write);
    void write.finally(() => this.pending.delete(write));
    return write;
  }

  list(query: AuditLogQuery) {
    return this.logs.list(query);
  }

  /** Waits for every write started so far. */
  async flush() {
    await Promise.all(this.pending);
  }

  async onApplicationShutdown() {
    await this.flush();
  }

  private async write(
    input: AuditInput,
    context: AuditInput['context'] & object,
    signedIn: User | null,
  ): Promise<void> {
    try {
      const actorId = input.actorId !== undefined ? input.actorId : (signedIn?.id ?? null);
      const actorRoles = input.actorRoles ?? (await this.rolesOf(actorId, signedIn));
      const meta = sanitizeMeta(input.meta);
      await this.logs.insert({
        at: input.at ?? new Date(),
        action: input.action,
        outcome: input.outcome ?? 'success',
        actorId,
        actorRoles,
        ...(input.resourceType && { resourceType: input.resourceType }),
        ...(input.resourceId && { resourceId: input.resourceId }),
        ...(input.caseRef && { caseRef: input.caseRef }),
        ...(context.ip && { ip: context.ip }),
        ...(context.userAgent && { userAgent: context.userAgent }),
        ...(context.requestId && { requestId: context.requestId }),
        ...(meta && { meta }),
      });
    } catch (error) {
      this.fail(input.action, error);
    }
  }

  /** The signed-in user's roles when they are the actor, else the actor's account's roles. */
  private async rolesOf(actorId: string | null, signedIn: User | null): Promise<string[]> {
    if (!actorId) return [];
    if (signedIn?.id === actorId) return [...signedIn.roles];
    if (!isValidObjectId(actorId)) return [];
    const user = await this.users.findById(actorId);
    return user ? [...user.roles] : [];
  }

  private fail(action: string, error: unknown) {
    this.logger.error('Audit entry not stored', {
      action,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
