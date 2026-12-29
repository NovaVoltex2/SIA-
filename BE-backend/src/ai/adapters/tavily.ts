import type { ProviderAdapter } from '../ai.types.js';
import { bearer, providerFetch, providerJson } from '../http.js';

/** Web search. The "model" is the search depth (`basic`, `advanced`). */
export const tavilyAdapter: ProviderAdapter = {
  key: 'required',
  customBaseUrl: false,
  assumedFeatures: {},
  clients: {
    web_search: (config, spec) => ({
      async search({ query, limit, domains }, signal) {
        const { results = [] } = await providerJson<{ results?: { title: string; url: string; content: string; score?: number }[] }>(config, '/search', {
          headers: bearer(config),
          body: { query, search_depth: spec.name, max_results: limit, ...(domains?.length && { include_domains: domains }) },
          signal,
        });
        return results.map(({ title, url, content, score }) => ({ title, url, content, ...(score !== undefined && { score }) }));
      },
    }),
  },
  async check(config, signal) {
    // Reads the account's usage: checks the key without spending a search.
    const response = await providerFetch(config, '/usage', { method: 'GET', headers: bearer(config), signal });
    await response.body?.cancel();
    return ['basic', 'advanced'];
  },
};
