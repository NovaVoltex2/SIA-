import { type ComponentProps, type ReactNode, useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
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
