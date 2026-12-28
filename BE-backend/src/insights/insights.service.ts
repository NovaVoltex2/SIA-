import { Injectable } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { CategoriesRepository } from '../network/categories.repository.js';
import { isListed, URGENCIES, type Provider } from '../network/network.types.js';
import { ProvidersRepository } from '../network/providers.repository.js';
import { ResponseStatsRepository, type StatsFilter } from '../response/response-stats.repository.js';
import { REFERRAL_STATUSES } from '../response/response.types.js';
import { toCsv, type CsvValue } from './csv.js';
import { InsightsPolicy } from './insights.policy.js';
import type { Bucket, ExportQuery, InsightsFilter, InsightsQuery } from './insights.schemas.js';
import {
  byCategoryView,
  DURATION_METRICS,
  overviewView,
  referralOutcomesView,
  REPORTED_REQUEST_STATUSES,
  responseTimesView,
  type ProviderLoadRow,
} from './insights.views.js';
import { MIN_CELL_SIZE } from './stats.js';

/** Most providers listed in the load report (the directory is far smaller). */
const LOAD_PROVIDER_LIMIT = 1000;

/** SIA Insights: admin reports built from aggregation pipelines. Aggregates only. */
@Injectable()
export class InsightsService {
  constructor(
    private readonly stats: ResponseStatsRepository,
    private readonly providers: ProvidersRepository,
    private readonly categories: CategoriesRepository,
    private readonly policy: InsightsPolicy,
    private readonly context: AuthenticationContext,
  ) {}

  async overview(query: InsightsQuery) {
    return overviewView(await this.stats.requestCounts(statsFilter(query)), query, this.threshold());
  }

  async requestsByCategory(query: InsightsQuery & { bucket?: Bucket }) {
    const [rows, categories] = await Promise.all([
      this.stats.countsByCategory(statsFilter(query), query.bucket),
      this.categories.list({ activeOnly: false }),
    ]);
    const labels = new Map(categories.map((category) => [category.slug, category.label]));
    return byCategoryView(rows, labels, query, query.bucket, this.threshold());
  }

  async responseTimes(query: InsightsQuery) {
    return responseTimesView(
      await this.stats.responseDurations(statsFilter(query)),
      query,
      this.threshold(),
    );
  }

  async referralOutcomes(query: InsightsQuery) {
    const rows = await this.stats.referralOutcomes(statsFilter(query));
    const providers = await this.providers.findManyByIds(rows.map((row) => row.providerId));
    const names = new Map([...providers.values()].map((provider) => [provider.id, provider.name]));
    return referralOutcomesView(rows, names, query, this.threshold());
  }

  /**
   * Active referrals per provider now (the date range doesn't apply), with every verified,
   * non-archived provider listed even at zero. Counts per provider describe its workload, not
   * students, so they are not suppressed.
   */
  async providersLoad(query: InsightsQuery) {
    const load = await this.stats.activeLoad(query.providerId);
    const providers = new Map<string, Provider>();
    if (query.providerId) {
      for (const [id, provider] of await this.providers.findManyByIds([query.providerId])) {
        providers.set(id, provider);
      }
    } else {
      const page = await this.providers.search({
        verification: 'verified',
        listedOnly: false,
        includeArchived: false,
        page: 1,
        limit: LOAD_PROVIDER_LIMIT,
      });
      for (const provider of page.items) providers.set(provider.id, provider);
    }
    // Providers archived or unverified since, but still holding active referrals.
    const missing = load.map((row) => row.providerId).filter((id) => !providers.has(id));
    for (const [id, provider] of await this.providers.findManyByIds(missing)) providers.set(id, provider);

    const byProvider = new Map(load.map((row) => [row.providerId, row]));
    const ids = new Set([...providers.keys(), ...byProvider.keys()]);
    const items: ProviderLoadRow[] = [...ids].map((providerId) => {
      const provider = providers.get(providerId);
      const counts = byProvider.get(providerId) ?? { pendingConsent: 0, awaitingResponse: 0, accepted: 0 };
      return {
        providerId,
        name: provider?.name ?? null,
        acceptingReferrals: provider?.acceptingReferrals ?? null,
        listed: provider ? isListed(provider) : false,
        pendingConsent: counts.pendingConsent,
        awaitingResponse: counts.awaitingResponse,
        accepted: counts.accepted,
        active: counts.pendingConsent + counts.awaitingResponse + counts.accepted,
      };
    });
    items.sort((a, b) => b.active - a.active || (a.name ?? '').localeCompare(b.name ?? ''));
    return {
      asOf: new Date().toISOString(),
      filters: { providerId: query.providerId ?? null },
      items,
    };
  }

  /** One dataset as CSV, with a filename naming the dataset and the range. */
  async exportCsv(query: ExportQuery): Promise<{ filename: string; csv: string }> {
    const rows = await this.csvRows(query);
    const day = (date: Date) => date.toISOString().slice(0, 10);
    return {
      filename: `sia-insights-${query.dataset}-${day(query.from)}-to-${day(query.to)}.csv`,
      csv: toCsv(rows.header, rows.rows),
    };
  }

  private async csvRows(query: ExportQuery): Promise<{ header: string[]; rows: CsvValue[][] }> {
    const k = this.threshold();
    const cell = (value: number | null) => (value === null ? `<${k}` : value);
    switch (query.dataset) {
      case 'overview': {
        const report = await this.overview(query);
        return {
          header: ['group', 'key', 'count'],
          rows: [
            ['requests', 'total', report.total],
            ['requests', 'open', cell(report.open)],
            ['requests', 'closed', cell(report.closed)],
            ['requests', 'escalated', cell(report.escalated)],
            ...REPORTED_REQUEST_STATUSES.map((s) => ['status', s, cell(report.byStatus[s])]),
            ...URGENCIES.map((u) => ['urgency', u, cell(report.byUrgency[u])]),
          ],
        };
      }
      case 'requests-by-category': {
        const report = await this.requestsByCategory(query);
        return {
          header: ['category', 'label', 'bucket_start', 'count'],
          rows: report.items.flatMap((item) =>
            item.buckets
              ? item.buckets.map((b) => [item.category, item.label, b.start, cell(b.count)])
              : [[item.category, item.label, null, cell(item.total)]],
          ),
        };
      }
      case 'response-times': {
        const report = await this.responseTimes(query);
        return {
          header: ['metric', 'count', 'median_ms', 'p90_ms'],
          rows: DURATION_METRICS.map((metric) => {
            const m = report.metrics[metric];
            return m.count === null
              ? [metric, `<${k}`, null, null]
              : [metric, m.count, m.medianMs, m.p90Ms];
          }),
        };
      }
      case 'referral-outcomes': {
        const report = await this.referralOutcomes(query);
        return {
          header: ['provider_id', 'provider_name', 'status', 'count'],
          rows: [
            ...REFERRAL_STATUSES.map((s) => ['all', 'All providers', s, cell(report.byStatus[s])]),
            ...report.byProvider.flatMap((p) =>
              REFERRAL_STATUSES.map((s) => [p.providerId, p.name, s, cell(p.byStatus[s])]),
            ),
          ],
        };
      }
      case 'providers-load': {
        const report = await this.providersLoad(query);
        return {
          header: [
            'provider_id',
            'provider_name',
            'accepting_referrals',
            'listed',
            'pending_consent',
            'awaiting_response',
            'accepted',
            'active',
          ],
          rows: report.items.map((p) => [
            p.providerId,
            p.name,
            p.acceptingReferrals,
            p.listed,
            p.pendingConsent,
            p.awaitingResponse,
            p.accepted,
            p.active,
          ]),
        };
      }
    }
  }

  /** 0 (show everything) for super admins, MIN_CELL_SIZE for everyone else. */
  private threshold(): number {
    return this.policy.seeSmallCounts(this.context.requireUser()) ? 0 : MIN_CELL_SIZE;
  }
}

function statsFilter(filter: InsightsFilter): StatsFilter {
  return {
    from: filter.from,
    to: filter.to,
    ...(filter.categorySlug && { category: filter.categorySlug }),
    ...(filter.providerId && { providerId: filter.providerId }),
  };
}
