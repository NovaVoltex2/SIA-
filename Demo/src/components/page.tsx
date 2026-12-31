import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function Page({ title, intro, actions, children }: { title: ReactNode; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 pt-4 pb-10 lg:pt-8">
      <header className="flex flex-wrap items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <h1 className="text-2xl tracking-tight break-words">{title}</h1>
          {intro && <div className="mt-1 max-w-2xl text-sm text-muted-foreground">{intro}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** A white panel on the grey page. */
export function Panel({ title, intro, actions, className, children }: { title?: ReactNode; intro?: ReactNode; actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl bg-card">
      {title && (
        <div className="flex flex-wrap items-start justify-between gap-2 px-5 pt-4">
          <div>
            <h2 className="font-medium">{title}</h2>
            {intro && <p className="mt-0.5 text-sm text-muted-foreground">{intro}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={cn(title && 'pt-3', className)}>{children}</div>
    </section>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 px-5 pb-5 text-sm sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words">{value ?? 'Not given'}</dd>
        </div>
      ))}
    </dl>
  );
}
