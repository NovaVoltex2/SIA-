import { Button } from '@/components/ui/button';

/** Previous and Next for lists that answer with a page number and a total. */
export function Pager({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (page: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t px-5 py-3 text-sm text-muted-foreground">
      <span>{total} in total, page {page} of {Math.max(1, Math.ceil(total / limit))}</span>
      <span className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" variant="secondary" disabled={page * limit >= total} onClick={() => onPage(page + 1)}>Next</Button>
      </span>
    </div>
  );
}
