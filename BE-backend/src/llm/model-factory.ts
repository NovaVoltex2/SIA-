import { buildTarget } from '../ai/ai-registry.service.js';
import type { Capability } from '../ai/ai.types.js';
import { ProviderRunner, type RunTarget } from '../ai/provider-runner.js';
import { CurrentChatModel, CurrentEmbeddingModel, type TargetSource } from '../ai/routed-models.js';
import type { LlmModelSettings } from './llm.config.js';
import type { ChatModel, EmbeddingModel } from './llm.types.js';

/** The environment's models without the app or its database, for the evaluation commands. */
export function createChatModel(settings: LlmModelSettings): ChatModel {
  return new CurrentChatModel(fixed(settings), new ProviderRunner());
}

export function createEmbeddingModel(settings: LlmModelSettings): EmbeddingModel {
  return new CurrentEmbeddingModel(fixed(settings), new ProviderRunner());
}

function fixed(settings: LlmModelSettings): TargetSource {
  const lastTargets = <C extends Capability>(capability: C): RunTarget<C>[] | null => {
    if (capability !== 'chat' && capability !== 'embedding') return null;
    const target = settings.defaults[capability as 'chat' | 'embedding'];
    const provider = settings.providers.find(({ name }) => name === target.provider)!;
    return [buildTarget(capability, target, provider, settings)];
  };
  return { lastTargets, targets: async (capability) => lastTargets(capability) };
}
