import type { User } from '../users/user.types.js';

// Tells @nestjs/authentication the app's user type once:
// @CurrentUser(), AuthenticationContext and the providers follow it.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: User;
  }
}
