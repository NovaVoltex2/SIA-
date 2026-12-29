import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { FieldEncryptionService } from '../common/encryption/field-encryption.service.js';
import { assumed, defaultModel, type LlmModelSettings } from '../llm/llm.config.js';
import { LLM_SETTINGS } from '../llm/llm.tokens.js';
import { ADAPTERS } from './adapters/index.js';
import { AiProviderEntity, AiRouteEntity } from './ai-config.schema.js';
import { CAPABILITIES, type Capability, type CapabilityClients, type ModelSpec, type ProviderConfig, type RouteTarget } from './ai.types.js';
import { incompatibility, providerProblem } from './compatibility.js';
import { PROVIDER_PRESETS } from './provider-presets.js';
import { toProviderError } from './provider-error.js';
import type { RunTarget } from './provider-runner.js';
import type { TargetSource } from './routed-models.js';

/** How long an instance may keep using the previous configuration after a change. */
export const AI_CONFIG_TTL_MS = 5000;
/** Limit for a connection check. */
const CHECK_TIMEOUT_MS = 8000;

export interface Route {
  target: RouteTarget;
  fallbacks: RouteTarget[];
  source: 'environment' | 'api';
  updatedBy?: string;
  updatedAt?: Date;
}

/** The configuration at one moment: a call uses one snapshot from start to end. */
interface Snapshot {
  providers: Map<string, ProviderConfig>;
  routes: Map<Capability, Route>;
  targets: Map<Capability, RunTarget[]>;
}

export interface ProviderInput {
  adapter?: string;
  label?: string;
  baseUrl?: string;
  enabled?: boolean;
  /** Null removes the stored key (the environment's, if any, then applies again). */
  apiKey?: string | null;
  timeoutMs?: number | null;
  maxConcurrency?: number | null;
  requestsPerMinute?: number | null;
  models?: ModelSpec[];
}

export interface ProviderCheck {
  ok: boolean;
  problem?: string;
  latencyMs: number;
  /** Null: the provider can't list its models, so names weren't checked. */
  models: string[] | null;
}

/**
 * The one source of truth for which providers and models exist and which serves each
 * capability: the environment's defaults, overlaid with what super admins stored in the
 * database. The API and the worker both follow a change within AI_CONFIG_TTL_MS.
 */
@Injectable()
export class AiRegistry implements TargetSource {
  private readonly logger = new Logger(AiRegistry.name);
  private snapshot: Snapshot;
  private raw = '';
  private readAt = 0;
  private reading: Promise<void> | null = null;

  constructor(
    @InjectModel(AiProviderEntity.name) private readonly providerRows: Model<AiProviderEntity>,
    @InjectModel(AiRouteEntity.name) private readonly routeRows: Model<AiRouteEntity>,
    @Inject(LLM_SETTINGS) private readonly settings: LlmModelSettings,
    private readonly encryption: FieldEncryptionService,
  ) {
    this.snapshot = this.build([], []);
  }

  /** What to call for a capability, main model first; null when nothing is configured for it. */
  async targets<C extends Capability>(capability: C): Promise<RunTarget<C>[] | null> {
    await this.fresh();
    return this.lastTargets(capability);
  }

  /** The same from the last read, without going to the database. */
  lastTargets<C extends Capability>(capability: C): RunTarget<C>[] | null {
    const { snapshot } = this;
    const route = snapshot.routes.get(capability);
    if (!route) return null;
    let targets = snapshot.targets.get(capability) as RunTarget<C>[] | undefined;
    if (!targets) {
      targets = [route.target, ...route.fallbacks].map((target) => this.runTarget(capability, target, snapshot));
      snapshot.targets.set(capability, targets as unknown as RunTarget[]);
    }
    return targets;
  }

  /** A model that isn't the route's: a new embedding model while documents are re-indexed with it. */
  async targetFor<C extends Capability>(capability: C, target: RouteTarget): Promise<RunTarget<C>> {
    await this.fresh();
    const problem = this.problem(capability, target);
    if (problem) throw new ConflictException(problem);
    return this.runTarget(capability, target, this.snapshot);
  }

  async route(capability: Capability): Promise<Route | null> {
    await this.fresh();
    return this.snapshot.routes.get(capability) ?? null;
  }

  // ── Management ───────────────────────────────────────────────────────────

  /** Everything configured, without any key. */
  async overview() {
    await this.refresh(true);
    return {
      allowedProviders: this.settings.allowedProviders,
      routes: CAPABILITIES.map((capability) => this.routeView(capability)),
      providers: [...this.snapshot.providers.values()].map((provider) => this.providerView(provider)),
    };
  }

  /** One provider's configuration as an admin may see it. */
  async provider(name: string) {
    await this.refresh(true);
    return this.providerView(this.find(name));
  }

  async saveProvider(name: string, input: ProviderInput, userId: string) {
    await this.refresh(true);
    const existing = this.snapshot.providers.get(name);
    const builtIn = name in PROVIDER_PRESETS;
    if (builtIn && (input.adapter || input.baseUrl || input.label)) {
      throw new BadRequestException(`${name} is built in: its adapter, label and address can't be changed. Register a provider with another name instead`);
    }
    const adapter = input.adapter ?? existing?.adapter;
    if (!builtIn) {
      if (!adapter || !(input.baseUrl ?? existing?.baseUrl)) throw new BadRequestException('A new provider needs an adapter and a baseUrl');
      if (!ADAPTERS[adapter]?.customBaseUrl) {
        const usable = Object.entries(ADAPTERS).flatMap(([key, value]) => (value.customBaseUrl ? [key] : []));
        throw new BadRequestException(`adapter must be one of ${usable.join(', ')}`);
      }
      if (this.settings.production && input.baseUrl && !input.baseUrl.startsWith('https://')) {
        throw new BadRequestException('baseUrl must use https in production');
      }
    }
    const { apiKey, ...rest } = input;
    const set: Record<string, unknown> = { updatedBy: userId, updatedAt: new Date() };
    const unset: Record<string, ''> = {};
    for (const [field, value] of Object.entries(rest)) {
      if (value === null) unset[field] = '';
      else if (value !== undefined) set[field] = value;
    }
    if (set.baseUrl) set.baseUrl = (set.baseUrl as string).replace(/\/+$/, '');
    if (apiKey) set.apiKey = this.encryption.encrypt(apiKey, keyContext(name));
    // A key belongs to the address it was entered for: never send it to a new one.
    else if (apiKey === null || (existing && set.baseUrl && set.baseUrl !== existing.baseUrl)) unset.apiKey = '';
    this.refuseIfInUse(name, { set, unset });
    await this.providerRows.updateOne({ _id: name }, { $set: set, ...(Object.keys(unset).length && { $unset: unset }) }, { upsert: true });
    return this.provider(name);
  }

  /** Forgets a registered provider, or what was changed on a built-in one. */
  async removeProvider(name: string) {
    await this.refresh(true);
    this.find(name);
    this.refuseIfInUse(name, null);
    await this.providerRows.deleteOne({ _id: name });
    await this.refresh(true);
  }

  /** Calls the provider: is it reachable, is the key good, which models does it offer? */
  async checkProvider(name: string): Promise<ProviderCheck> {
    await this.refresh(true);
    const provider = this.find(name);
    const started = Date.now();
    const result = (extra: Pick<ProviderCheck, 'ok' | 'problem'> & Partial<ProviderCheck>): ProviderCheck => ({
      latencyMs: Date.now() - started,
      models: null,
      ...extra,
    });
    const { allowedProviders } = this.settings;
    // Not even a check goes to a provider this deployment may not use.
    const problem = allowedProviders && !allowedProviders.includes(name) ? `${name} is not in AI_ALLOWED_PROVIDERS` : providerProblem(provider);
    if (problem) return result({ ok: false, problem });
    const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
    try {
      return result({ ok: true, models: await ADAPTERS[provider.adapter].check(provider, signal) });
    } catch (error) {
      return result({ ok: false, problem: toProviderError(error, name, signal).message });
    }
  }

  /** Makes a model serve a capability, after checking that it can and that the provider answers. */
  async saveRoute(capability: Capability, target: RouteTarget, fallbacks: RouteTarget[], userId: string) {
    if (capability === 'embedding' && fallbacks.length) {
      throw new BadRequestException("Embeddings can't have fallbacks: vectors of another model can't be compared with the stored ones");
    }
    await this.refresh(true);
    const seen = new Set<string>();
    for (const candidate of [target, ...fallbacks]) {
      const id = `${candidate.provider}/${candidate.model}`;
      if (seen.has(id)) throw new BadRequestException(`${id} is listed twice`);
      seen.add(id);
      const problem = this.problem(capability, candidate) ?? (await this.availability(candidate));
      if (problem) throw new ConflictException(problem);
    }
    const set = { provider: target.provider, model: target.model, updatedBy: userId, updatedAt: new Date() };
    const optional = { parameters: target.parameters, fallbacks: fallbacks.length ? fallbacks : undefined };
    await this.routeRows.updateOne(
      { _id: capability },
      {
        $set: { ...set, ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value)) },
        $unset: Object.fromEntries(Object.entries(optional).flatMap(([field, value]) => (value ? [] : [[field, '']]))),
      },
      { upsert: true },
    );
    await this.refresh(true);
    return this.routeView(capability);
  }

  /** Back to the environment's default. */
  async resetRoute(capability: Capability) {
    await this.routeRows.deleteOne({ _id: capability });
    await this.refresh(true);
    return this.routeView(capability);
  }

  /** Providers with a model for `capability` that are configured here, and that model. */
  async candidates(capability: Capability): Promise<RouteTarget[]> {
    await this.refresh(true);
    return [...this.snapshot.providers.values()].flatMap((provider) => {
      const model = defaultModel(provider, capability);
      const target = model && { provider: provider.name, model };
      return target && !this.problem(capability, target) ? [target] : [];
    });
  }

  /** The provider's usual model for a capability; undefined when it has none. */
  async usualModel(name: string, capability: Capability): Promise<string | undefined> {
    await this.refresh(true);
    return defaultModel(this.find(name), capability);
  }

  knows(name: string): boolean {
    return this.snapshot.providers.has(name);
  }

  /** The adapter of a provider; the generic one for a provider that isn't registered yet. */
  adapterOf(name: string): string {
    return this.snapshot.providers.get(name)?.adapter ?? 'openai_compatible';
  }

  isLocal(name: string): boolean {
    return !!ADAPTERS[this.find(name).adapter].local;
  }

  /** Why the provider can't serve this model right now (asks it), or null. */
  async availability(target: RouteTarget): Promise<string | null> {
    const check = await this.checkProvider(target.provider);
    if (!check.ok) return check.problem!;
    if (!check.models || check.models.includes(target.model)) return null;
    const { adapter } = this.find(target.provider);
    return adapter === 'ollama'
      ? `The model isn't downloaded: run "ollama pull ${target.model}"`
      : `${target.provider} doesn't offer ${target.model} to this key`;
  }

  /** Reads the configuration again if it is older than AI_CONFIG_TTL_MS. */
  async fresh(): Promise<void> {
    if (Date.now() - this.readAt < AI_CONFIG_TTL_MS) return;
    this.reading ??= this.refresh().finally(() => (this.reading = null));
    await this.reading;
  }

  // ── Internals ────────────────────────────────────────────────────────────

  /** A database failure keeps the last known configuration, unless `strict`. */
  private async refresh(strict = false): Promise<void> {
    try {
      const [providers, routes] = await Promise.all([
        this.providerRows.find().lean<AiProviderEntity[]>(),
        this.routeRows.find().lean<AiRouteEntity[]>(),
      ]);
      const raw = JSON.stringify([providers, routes]);
      if (raw !== this.raw) {
        this.rows = { providers, routes };
        this.snapshot = this.build(providers, routes);
        this.raw = raw;
      }
    } catch (error) {
      if (strict) throw error;
      this.logger.error(`Reading the AI configuration failed, keeping the last one: ${(error as Error).message}`);
    }
    this.readAt = Date.now();
  }
  private rows: { providers: AiProviderEntity[]; routes: AiRouteEntity[] } = { providers: [], routes: [] };

  private build(providerRows: AiProviderEntity[], routeRows: AiRouteEntity[], warn = (message: string) => this.logger.warn(message)): Snapshot {
    const providers = new Map(this.settings.providers.map((provider) => [provider.name, provider]));
    for (const row of providerRows) {
      const base = providers.get(row._id);
      if (!base && (!row.adapter || !ADAPTERS[row.adapter])) continue;
      providers.set(row._id, this.overlay(base, row));
    }
    const snapshot: Snapshot = { providers, routes: new Map(), targets: new Map() };
    for (const capability of ['chat', 'embedding'] as const) {
      snapshot.routes.set(capability, { target: this.settings.defaults[capability], fallbacks: [], source: 'environment' });
    }
    for (const row of routeRows) {
      const capability = CAPABILITIES.find((known) => known === row._id);
      if (!capability) continue;
      const provider = providers.get(row.provider);
      const model = row.model ?? (provider && defaultModel(provider, capability));
      const target: RouteTarget = { provider: row.provider, model: model ?? '', ...(row.parameters && { parameters: row.parameters }) };
      // No longer usable here (no key any more, not allowed): back to the environment's default.
      const problem = this.problem(capability, target, snapshot);
      if (problem) {
        warn(`Ignoring the stored ${capability} route: ${problem}`);
        continue;
      }
      const fallbacks = (row.fallbacks ?? []).filter((fallback) => {
        const reason = this.problem(capability, fallback, snapshot);
        if (reason) warn(`Ignoring a ${capability} fallback: ${reason}`);
        return !reason;
      });
      snapshot.routes.set(capability, { target, fallbacks, source: 'api', updatedBy: row.updatedBy, updatedAt: row.updatedAt });
    }
    return snapshot;
  }

  private overlay(base: ProviderConfig | undefined, row: AiProviderEntity): ProviderConfig {
    const models = new Map((base?.models ?? []).map((model) => [model.name, model]));
    for (const model of row.models ?? []) models.set(model.name, model);
    const provider: ProviderConfig = {
      name: row._id,
      label: row.label ?? base?.label ?? row._id,
      adapter: base?.adapter ?? row.adapter!,
      builtIn: !!base,
      enabled: row.enabled ?? base?.enabled ?? true,
      maxConcurrency: row.maxConcurrency ?? base?.maxConcurrency ?? 8,
      models: [...models.values()],
      options: base?.options ?? PROVIDER_PRESETS.custom.options,
    };
    const baseUrl = base ? base.baseUrl : row.baseUrl;
    const timeoutMs = row.timeoutMs ?? base?.timeoutMs;
    if (baseUrl) provider.baseUrl = baseUrl;
    if (timeoutMs) provider.timeoutMs = timeoutMs;
    if (row.requestsPerMinute) provider.requestsPerMinute = row.requestsPerMinute;
    if (base?.apiKey) Object.assign(provider, { apiKey: base.apiKey, keySource: 'environment' });
    if (row.apiKey) {
      try {
        Object.assign(provider, { apiKey: this.encryption.decrypt(row.apiKey, keyContext(row._id)), keySource: 'stored' });
      } catch {
        this.logger.error(`The stored API key of ${row._id} can't be decrypted (DATA_ENCRYPTION_KEY changed?): enter it again`);
      }
    }
    return provider;
  }

  private problem(capability: Capability, target: RouteTarget, snapshot = this.snapshot): string | null {
    return incompatibility(capability, target, snapshot.providers.get(target.provider), this.settings);
  }

  private runTarget<C extends Capability>(capability: C, target: RouteTarget, snapshot: Snapshot): RunTarget<C> {
    return buildTarget(capability, target, snapshot.providers.get(target.provider)!, this.settings);
  }

  /** Saving or removing must not silently change who serves a capability: the admin moves the route first. */
  private refuseIfInUse(
    name: string,
    change: { set: Record<string, unknown>; unset: Record<string, ''> } | null,
  ) {
    const old = this.rows.providers.find((row) => row._id === name);
    const others = this.rows.providers.filter((row) => row._id !== name);
    const cleared = Object.fromEntries(Object.keys(change?.unset ?? {}).map((field) => [field, undefined]));
    const next = change && Object.assign({}, old, { _id: name }, change.set, cleared);
    const after = this.build(next ? [...others, next as unknown as AiProviderEntity] : others, this.rows.routes, () => undefined);
    for (const [capability, route] of this.snapshot.routes) {
      const uses = [route.target, ...route.fallbacks].find((target) => target.provider === name);
      if (uses && !this.problem(capability, uses) && this.problem(capability, uses, after)) {
        throw new ConflictException(`${name} serves ${capability}: move that route to another provider first`);
      }
    }
  }

  private find(name: string): ProviderConfig {
    const provider = this.snapshot.providers.get(name);
    if (!provider) throw new NotFoundException(`There is no provider called ${name}`);
    return provider;
  }

  private routeView(capability: Capability) {
    const route = this.snapshot.routes.get(capability);
    if (!route) return { capability, configured: false as const };
    const problem = this.problem(capability, route.target);
    return { capability, configured: true as const, ...route.target, fallbacks: route.fallbacks, ...pick(route), ...(problem && { problem }) };
  }

  /** Field by field, so a new secret can't slip out. */
  private providerView(provider: ProviderConfig) {
    const { name, label, adapter, builtIn, enabled, baseUrl, timeoutMs, maxConcurrency, requestsPerMinute, models } = provider;
    const { allowedProviders } = this.settings;
    const allowed = !allowedProviders || allowedProviders.includes(name);
    const problem = allowed ? providerProblem(provider) : `${name} is not in AI_ALLOWED_PROVIDERS`;
    return {
      name,
      label,
      adapter,
      builtIn,
      enabled,
      allowed,
      ready: !problem,
      ...(problem && { problem }),
      ...(baseUrl && { baseUrl }),
      hasKey: !!provider.apiKey,
      ...(provider.keySource && { keySource: provider.keySource }),
      timeoutMs: timeoutMs ?? this.settings.timeoutMs,
      maxConcurrency,
      ...(requestsPerMinute && { requestsPerMinute }),
      capabilities: Object.keys(ADAPTERS[adapter].clients) as Capability[],
      models,
    };
  }
}

/** Shared with the evaluation commands, which run without a database. */
export function buildTarget<C extends Capability>(
  capability: C,
  target: RouteTarget,
  provider: ProviderConfig,
  settings: Pick<LlmModelSettings, 'timeoutMs' | 'dimensions'>,
): RunTarget<C> {
  const model = provider.models.find((spec) => spec.name === target.model)!;
  const factory = ADAPTERS[provider.adapter].clients[capability]! as (
    provider: ProviderConfig,
    model: ModelSpec,
    parameters: RouteTarget['parameters'] & { dimensions: number },
  ) => CapabilityClients[C];
  return {
    provider,
    model,
    client: factory(provider, model, { ...target.parameters, dimensions: target.parameters?.dimensions ?? settings.dimensions }),
    timeoutMs: provider.timeoutMs ?? settings.timeoutMs,
    ...(target.parameters && { parameters: target.parameters }),
  };
}

/** Fills in the features an admin left out. */
export function describeModel(provider: string, adapter: string, model: Omit<ModelSpec, 'features'> & Partial<Pick<ModelSpec, 'features'>>): ModelSpec {
  if (!model.capabilities.includes('chat')) return { ...model, features: model.features ?? {} };
  const base = provider in PROVIDER_PRESETS && adapter === 'openai_compatible' ? assumed(provider, 'chat') : (ADAPTERS[adapter]?.assumedFeatures ?? {});
  return { ...model, features: { ...base, ...model.features } };
}

const keyContext = (name: string) => `ai_provider:${name}`;
const pick = ({ source, updatedBy, updatedAt }: Route) => ({ source, ...(updatedBy && { updatedBy }), ...(updatedAt && { updatedAt }) });
