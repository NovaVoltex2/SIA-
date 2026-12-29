import { Injectable } from '@nestjs/common';
import { AuthenticationStorage, type SessionStore } from '@nestjs/authentication';

/**
 * SIA signs in with bearer tokens only: there are no cookie sessions. The package still asks for a
 * SessionStore once password reset is on (a reset ends the user's sessions too) and refuses its
 * in-memory one in production. This one is always empty, and refuses to hold any.
 */
@Injectable()
export class NoSessionStore implements SessionStore {
  constructor(storage: AuthenticationStorage) {
    storage.registerSource({ sessions: this });
  }

  async getSession() {
    return undefined;
  }

  async createSession(): Promise<void> {
    throw new Error('SIA has no cookie sessions: issue tokens with TokenService');
  }

  async touchSession() {}

  async deleteSession() {
    return false;
  }

  async listUserSessions() {
    return [];
  }

  async deleteUserSessions() {}
}
