import { call } from '@/api/client';
import type { ProviderPage } from '@/api/types';
import { FormChoice } from '@/components/field';
import { ErrorNote } from '@/components/states';
import { useQuery } from '@/hooks/use-query';

/** Picks a provider to propose to a student. The form field is `providerId`. */
export function ProviderChoice({ category, exclude }: { category: string; exclude?: string }) {
  const providers = useQuery(`refer:${category}:${exclude}`, async (signal) => {
    const open = async (query: object) =>
      (await call<ProviderPage>('GET /providers', { auth: false, query: { ...query, limit: 50 }, signal })).items.filter((item) => item.acceptingReferrals && item.id !== exclude);
    const matching = await open({ category });
    return matching.length ? matching : open({});
  });
  const items = providers.data ?? [];
  return (
    <>
      <ErrorNote error={providers.error} />
      <FormChoice
        label="Provider"
        name="providerId"
        options={items.map((provider) => ({ value: provider.id, label: provider.name }))}
        hint={items.length ? 'Those for this category that take requests now, or all of them if none match.' : providers.loading ? 'Loading the directory.' : 'No verified provider takes requests now.'}
      />
    </>
  );
}
