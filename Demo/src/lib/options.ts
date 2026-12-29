import { humanize } from '@/lib/format';

/** Select options from a list of API values. */
export const options = (values: readonly string[]) => values.map((value) => ({ value, label: humanize(value) }));
