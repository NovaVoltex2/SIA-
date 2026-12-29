import { TextField } from '@/components/field';

/** The fields and limits of POST /auth/register. */
export function RegisterFields() {
  return (
    <>
      <TextField label="Full name" name="displayName" autoComplete="off" minLength={2} maxLength={100} required />
      <TextField label="Email" name="email" type="email" autoComplete="off" maxLength={254} required />
      <TextField label="Password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint="At least 10 characters." required />
      <TextField label="Institution" name="institution" minLength={2} maxLength={150} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Matricule (optional)" name="matricule" maxLength={50} />
        <TextField label="Faculty (optional)" name="faculty" minLength={2} maxLength={150} />
      </div>
    </>
  );
}

/** Leaves out empty optional fields: the API refuses empty strings. */
export function readRegisterForm(form: HTMLFormElement) {
  return Object.fromEntries([...new FormData(form)].filter(([, value]) => String(value).trim() !== ''));
}
