import { Link } from 'react-router';
import { API_BASE_URL } from '@/api/client';
import { type Endpoint, ENDPOINTS } from '@/api/endpoints';
import { useLog } from '@/api/log';
import { Page, Panel } from '@/components/page';
import { HttpBadge } from '@/components/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/** Which student endpoints this tab has exercised, and how the last call went. */
export function EndpointsPage() {
  const log = useLog();
  const groups = Object.groupBy(Object.entries(ENDPOINTS), ([, info]) => info.group);
  const called = new Set(log.map((entry) => entry.endpoint));
  const tested = Object.keys(ENDPOINTS).filter((key) => called.has(key)).length;

  return (
    <Page title="Endpoints" intro={`${tested} of ${Object.keys(ENDPOINTS).length} called in this tab, against ${API_BASE_URL}. Open the API log for the full requests and responses.`}>
      {Object.entries(groups).map(([group, rows]) => (
        <Panel key={group} title={group}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[42%] pl-5">Endpoint</TableHead>
                <TableHead>Test it from</TableHead>
                <TableHead className="w-28 pr-5">Last answer</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows!.map(([key, info]) => {
                const last = log.find((entry) => entry.endpoint === (key as Endpoint));
                return (
                  <TableRow key={key}>
                    <TableCell className="pl-5 whitespace-normal">
                      {info.title}
                      <span className="block text-xs break-all text-muted-foreground">{key}</span>
                    </TableCell>
                    <TableCell className="whitespace-normal"><Link to={info.to} className="underline underline-offset-4">{info.where}</Link></TableCell>
                    <TableCell className="pr-5">{last ? <HttpBadge status={last.status} streaming={last.streaming} /> : <span className="text-muted-foreground">Not called</span>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Panel>
      ))}
    </Page>
  );
}
