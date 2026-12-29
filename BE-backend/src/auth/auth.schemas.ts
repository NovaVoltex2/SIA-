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

const currentPassword = z.string().min(1).max(1024);
const totpCode = z.string().trim().regex(/^\d{6}$/, 'must be the 6 digits from the authenticator app');

/** `code` or `recoveryCode`: for accounts with two-step login (without one: 401 `mfa_required`). */
export const signInSchema = z
  .strictObject({
    email,
    password: currentPassword,
    code: totpCode.optional(),
    recoveryCode: z.string().trim().min(1).max(32).optional(),
  })
  .refine((body) => !(body.code && body.recoveryCode), { message: 'send code or recoveryCode, not both' });
export type SignInInput = z.infer<typeof signInSchema>;

export const refreshTokenSchema = z.strictObject({
  refreshToken: z.string().min(1).max(512),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export const forgotPasswordSchema = z.strictObject({ email });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.strictObject({ token: z.string().min(1).max(512), password: newPassword });
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const changePasswordSchema = z.strictObject({ currentPassword, newPassword });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Starting, replacing or turning off two-step login asks for the password again. */
export const mfaEnrollSchema = z.strictObject({ password: currentPassword });
export type MfaEnrollInput = z.infer<typeof mfaEnrollSchema>;

export const mfaConfirmSchema = z.strictObject({ code: totpCode });
export type MfaConfirmInput = z.infer<typeof mfaConfirmSchema>;
