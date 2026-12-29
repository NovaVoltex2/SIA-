import { Link } from 'react-router';
import type { RequestSummary } from '@/api/types';
import { StatusBadge } from '@/components/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDate, humanize } from '@/lib/format';

export function RequestTable({ items, base = '/requests' }: { items: RequestSummary[]; base?: string }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Request</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Urgency</TableHead>
          <TableHead className="hidden lg:table-cell">Category</TableHead>
          <TableHead className="pr-5">Created</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.ref}>
            <TableCell className="max-w-72 pl-5 whitespace-normal">
              <Link to={`${base}/${item.ref}`} className="font-medium underline-offset-4 hover:underline">{item.title}</Link>
              <span className="block text-xs text-muted-foreground tabular-nums">{item.ref}</span>
            </TableCell>
            <TableCell><StatusBadge status={item.status} /></TableCell>
            <TableCell><StatusBadge status={item.urgency} /></TableCell>
            <TableCell className="hidden lg:table-cell">{humanize(item.category)}</TableCell>
            <TableCell className="pr-5 text-muted-foreground">{formatDate(item.createdAt)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
