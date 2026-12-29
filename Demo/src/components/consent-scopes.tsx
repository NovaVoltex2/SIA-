import type { ConsentScope } from '@/api/types';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

export const SCOPE_LABELS: Record<ConsentScope, string> = {
  share_summary: 'What the request is about',
  share_contact: 'My name and email',
  share_documents: 'The files I attach',
};

/** What to share with a provider. The API requires `share_summary`. */
export function ConsentScopes({ value, onChange }: { value: ConsentScope[]; onChange: (value: ConsentScope[]) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">What may they see?</legend>
      {(Object.keys(SCOPE_LABELS) as ConsentScope[]).map((scope) => (
        <Label key={scope} className="font-normal">
          <Checkbox
            checked={value.includes(scope)}
            disabled={scope === 'share_summary'}
            onCheckedChange={(checked) => onChange(checked ? [...value, scope] : value.filter((item) => item !== scope))}
          />
          {SCOPE_LABELS[scope]}
          {scope === 'share_summary' && <span className="text-muted-foreground">(always needed)</span>}
        </Label>
      ))}
    </fieldset>
  );
}
