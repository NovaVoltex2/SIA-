import type { LlmModelSettings } from '../llm/llm.config.js';
import { ADAPTERS } from './adapters/index.js';
import type { Capability, ModelParameters, ModelSpec, ProviderConfig, RouteTarget } from './ai.types.js';

/** The most dimensions an Atlas vector index takes. */
export const MAX_DIMENSIONS = 8192;

export type Limits = Pick<LlmModelSettings, 'maxInputTokens' | 'maxOutputTokens' | 'allowedProviders' | 'dimensions'>;

/**
 * Why a provider and model can't serve a capability of this app, or null when they can. Checked
 * before a route is saved and again whenever it is used, for the main model and every fallback.
 */
export function incompatibility(
  capability: Capability,
  target: RouteTarget,
  provider: ProviderConfig | undefined,
  limits: Limits,
): string | null {
  const { allowedProviders } = limits;
  if (allowedProviders && !allowedProviders.includes(target.provider)) {
    return `${target.provider} can't be used here. Available: ${allowedProviders.join(', ')}`;
  }
  if (!provider) return `There is no provider called ${target.provider}`;
  const problem = providerProblem(provider);
  if (problem) return problem;
  if (!ADAPTERS[provider.adapter].clients[capability]) return `${provider.label} has no ${capability} API here`;
  const model = provider.models.find((spec) => spec.name === target.model);
  if (!model) return `${target.model} is not registered for ${provider.name}: add it to the provider's models first`;
  if (!model.capabilities.includes(capability)) return `${model.name} is not registered for ${capability}`;
  return featureProblem(capability, model, target.parameters ?? {}, limits);
}

export function providerProblem(provider: ProviderConfig): string | null {
  const adapter = ADAPTERS[provider.adapter];
  if (!adapter) return `${provider.name} uses an unknown adapter`;
  if (!provider.enabled) return `${provider.name} is disabled`;
  if (!provider.baseUrl && provider.adapter !== 'fake') return `${provider.name} has no address configured`;
  if (adapter.key === 'required' && !provider.apiKey) return `${provider.name} has no API key configured`;
  return null;
}

function featureProblem(capability: Capability, { name, features }: ModelSpec, parameters: ModelParameters, limits: Limits): string | null {
  if (capability === 'chat') {
    // Safety checks and classification need JSON; answers are streamed to the student.
    if (!features.structuredOutput || features.structuredOutput === 'none') return `${name} can't return structured output, which the assistant needs`;
    if (!features.streaming) return `${name} can't stream, which the assistant needs`;
    const thinking = features.reasoningTokens ?? 0;
    const output = Math.min(parameters.maxOutputTokens ?? Infinity, limits.maxOutputTokens) + thinking;
    if (features.maxOutputTokens && features.maxOutputTokens < output) return `${name} writes at most ${features.maxOutputTokens} tokens; the assistant asks for up to ${output}`;
    const window = limits.maxInputTokens + output;
    if (features.contextTokens && features.contextTokens < window) {
      return `${name} reads ${features.contextTokens} tokens; the assistant needs ${window} (LLM_MAX_INPUT_TOKENS and the output)`;
    }
  }
  if (capability === 'image_understanding' && !features.vision) return `${name} can't read images`;
  if (capability === 'embedding') {
    const dimensions = parameters.dimensions ?? limits.dimensions;
    if (dimensions > MAX_DIMENSIONS) return `The vector index takes at most ${MAX_DIMENSIONS} dimensions`;
    if (features.dimensions && !features.dimensions.includes(dimensions)) {
      return `${name} makes vectors of ${features.dimensions.join(', ')} numbers, not ${dimensions}`;
    }
  }
  return null;
}
