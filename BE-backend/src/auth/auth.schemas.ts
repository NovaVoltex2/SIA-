import { z } from 'zod';

/** Length rules apply at sign-up only, so passwords set under older rules still sign in. */
export const newPassword = z
  .string()
  .min(10, 'must be at least 10 characters')
  .max(128, 'must be at most 128 characters');

/** Trimmed and lower-cased first, then checked: `  Ama@UB.cm ` is accepted as `ama@ub.cm`. */
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const registerSchema = z.strictObject({
  email,
  password: newPassword,
  displayName: z.string().trim().min(2).max(100),
  institution: z.string().trim().min(2).max(150),
  matricule: z.string().trim().min(1).max(50).optional(),
  faculty: z.string().trim().min(2).max(150).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const signInSchema = z.strictObject({
  email,
  password: z.string().min(1).max(1024),
});
export type SignInInput = z.infer<typeof signInSchema>;

export const refreshTokenSchema = z.strictObject({
  refreshToken: z.string().min(1).max(512),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;
