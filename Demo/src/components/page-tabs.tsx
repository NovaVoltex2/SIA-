import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

/** Tabs kept in the address (`?tab=`), so each can be linked to. Only the open one loads its data. */
export function PageTabs({ tabs }: { tabs: { value: string; label: string; content: ReactNode }[] }) {
  const [search, setSearch] = useSearchParams();
  const value = tabs.find((tab) => tab.value === search.get('tab'))?.value ?? tabs[0].value;
  return (
    <Tabs value={value} onValueChange={(next) => setSearch(next === tabs[0].value ? {} : { tab: next }, { replace: true })} className="gap-4">
      <TabsList className="max-w-full justify-start overflow-x-auto overflow-y-hidden bg-card">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value} className="px-3">{tab.label}</TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value} className="space-y-4">{tab.content}</TabsContent>
      ))}
    </Tabs>
  );
}
