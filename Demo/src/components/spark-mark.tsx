import { Sparkles } from 'lucide-react';

export function SparkMark() {
  return (
    <span className="flex size-14 items-center justify-center rounded-full bg-card" aria-hidden>
      <Sparkles className="size-6" strokeWidth={1.5} />
    </span>
  );
}
