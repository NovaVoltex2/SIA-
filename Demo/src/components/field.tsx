import { type ComponentProps, type ReactNode, useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; className?: string; children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextField({ label, hint, className, ...input }: { label: string; hint?: ReactNode } & ComponentProps<typeof Input>) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id, hintId) => <Input id={id} aria-describedby={hintId} {...input} />}
    </Field>
  );
}

const ANY = '__any';

/** A select whose empty value means "any" (or "not chosen"). */
export function Choice({ label, value, onChange, options, anyLabel, hint, className, required }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  /** Offers an empty choice with this text. */
  anyLabel?: string;
  hint?: ReactNode;
  className?: string;
  required?: boolean;
}) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id, hintId) => (
        <Select value={value || (anyLabel ? ANY : '')} onValueChange={(next) => onChange(next === ANY ? '' : next)} required={required}>
          <SelectTrigger id={id} aria-describedby={hintId} className="w-full">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {anyLabel && <SelectItem value={ANY}>{anyLabel}</SelectItem>}
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

export function TextAreaField({ label, hint, className, ...input }: { label: string; hint?: ReactNode } & ComponentProps<typeof Textarea>) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id, hintId) => <Textarea id={id} aria-describedby={hintId} {...input} />}
    </Field>
  );
}

/** A select that belongs to a form: read it with `readForm`. */
export function FormChoice({ label, name, defaultValue, options, anyLabel, hint, className }: {
  label: string;
  name: string;
  defaultValue?: string;
  options: { value: string; label: string }[];
  anyLabel?: string;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id, hintId) => (
        <Select name={name} defaultValue={defaultValue || (anyLabel ? ANY : undefined)} required={!anyLabel}>
          <SelectTrigger id={id} aria-describedby={hintId} className="w-full">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {anyLabel && <SelectItem value={ANY}>{anyLabel}</SelectItem>}
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

/** Tick boxes sharing one name: read them with `readList`. */
export function CheckList({ label, name, options, defaultValue = [] }: { label: string; name: string; options: { value: string; label: string }[]; defaultValue?: readonly string[] }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">{label}</legend>
      <div className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {options.map((option) => (
          <Label key={option.value} className="font-normal">
            <Checkbox name={name} value={option.value} defaultChecked={defaultValue.includes(option.value)} />
            {option.label}
          </Label>
        ))}
      </div>
    </fieldset>
  );
}

/** The text fields of a form, without the empty ones: the API refuses empty strings. */
export function readForm(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries(
    [...new FormData(form)].flatMap(([key, value]) => (typeof value === 'string' && value.trim() && value !== ANY ? [[key, value.trim()]] : [])),
  );
}

export const readList = (form: HTMLFormElement, name: string) => new FormData(form).getAll(name).map(String);
