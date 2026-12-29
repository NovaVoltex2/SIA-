# AI providers

Every AI call in SIA goes through one layer (`src/ai`) that knows *capabilities* (chat, embeddings, reranking...), not vendors. Which provider and model serve a capability is configuration: environment variables for the default, the admin API to change it while the app runs. No business code names a vendor.

## What is in use, and what is ready but unused

| Capability | Used by | Works with |
|---|---|---|
| `chat` | the assistant: safety check, classification, answers, summaries | Gemini, Ollama, Anthropic, OpenAI-compatible |
| `embedding` | document search | Gemini, Ollama, Cohere, OpenAI-compatible |
| `rerank` | document search, **only when a route is set** | Cohere |
| `web_search` | nothing yet | Tavily |
| `speech_to_text`, `text_to_speech` | nothing yet | OpenAI-compatible |
| `image_understanding` | nothing yet | Anthropic, OpenAI-compatible |
| `image_generation` | nothing yet | OpenAI-compatible |

"Nothing yet" means the interface, the adapter and `AiService`'s method exist and are tested, but no student feature calls them. Tool calling is recorded as a model feature; the assistant's graph doesn't use it.

**Tested how:** the hosted providers have only been tested against local stub servers that imitate their APIs. No real key was available, so no real call to Gemini, OpenAI, Anthropic, Groq, Mistral, DeepSeek, OpenRouter, Cohere or Tavily has been made. Before relying on one: `POST /admin/ai/providers/<name>/test`, then `pnpm run eval:rag` and `pnpm run eval:classify` with it.

## How a call travels

```
AgentTools, RetrievalService, ingestion...
   │  LlmService (chat, embeddings: redaction, token limits, budget, call records)
   │  AiService  (rerank, web search, speech, images: redaction)
   ▼
AiRegistry      which provider + model + fallbacks serve this capability now
   ▼
ProviderRunner  time limit, concurrency, rate limits, one retry, pause when down, fallback, usage
   ▼
adapter         translates to one vendor API and back (src/ai/adapters)
```

| File | Role |
|---|---|
| `ai.types.ts` | capabilities, model features, the client interfaces, `ProviderAdapter` |
| `provider-presets.ts` | the built-in providers: address, adapter, quirks, a few models |
| `adapters/*` | one per vendor API |
| `ai-registry.service.ts` | single source of truth: presets + environment + database |
| `compatibility.ts` | what a model must be able to do for each capability |
| `provider-runner.ts` | reliability |
| `ai-usage.service.ts` | counters and costs |
| `routed-models.ts` | the `ChatModel` and `EmbeddingModel` the app injects |

## Providers

| Name | Adapter | Key variable | Models listed |
|---|---|---|---|
| `gemini` | `gemini` | `GEMINI_API_KEY` | `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL` |
| `ollama` | `ollama` | none | `OLLAMA_CHAT_MODEL`, `OLLAMA_EMBEDDING_MODEL` |
| `openai` | `openai_compatible` | `OPENAI_API_KEY` | embeddings and speech; name the chat model yourself |
| `anthropic` | `anthropic` | `ANTHROPIC_API_KEY` | `claude-opus-5-6`, `claude-sonnet-5-6`, `claude-haiku-5-5` |
| `groq`, `mistral`, `deepseek`, `openrouter` | `openai_compatible` | `<NAME>_API_KEY` | none: name them yourself |
| `cohere` | `cohere` | `COHERE_API_KEY` | none: name them yourself |
| `tavily` | `tavily` | `TAVILY_API_KEY` | `basic`, `advanced` (search depth) |
| `custom` | `openai_compatible` | `CUSTOM_AI_API_KEY` (optional) | any server with the OpenAI API, at `CUSTOM_AI_BASE_URL` |
| `fake` | `fake` | none | offline test models; refused in production |

Models are only listed where their name was checked. The addresses of Groq, Mistral, DeepSeek and OpenRouter come from third-party documentation (Open WebUI's), not from the vendors: the connection test tells whether they still hold.

Notes:
- **Anthropic** has no embeddings: pair it with another `EMBEDDING_PROVIDER`. Claude Opus 5.6 needs 30-day data retention on the Anthropic side. Anthropic's own option to answer a refused request with another Claude model is left off: switching models silently is not allowed here.
- **DeepSeek** accepts `json_object` but not `json_schema`. The layer adapts, and validates every structured reply in any case.

### What a model needs

| Capability | Needs |
|---|---|
| `chat` | streaming; structured output (`json_schema`, `json_object` or `prompt`); a context window of `LLM_MAX_INPUT_TOKENS` + output, when known |
| `embedding` | the requested vector size, when the model's sizes are known; at most 8192 |
| `image_understanding` | `vision` |
| the others | being registered for the capability |

This is checked when a route is saved, for the main model **and each fallback**, and again whenever the configuration is read.

## Configuration

### Environment: the default

```dotenv
LLM_PROVIDER=groq
LLM_MODEL=<model name>
GROQ_API_KEY=...              # a secret: never commit it
EMBEDDING_PROVIDER=gemini     # independent of chat; empty: same as LLM_PROVIDER
EMBEDDING_MODEL=
GEMINI_API_KEY=...
AI_ALLOWED_PROVIDERS=         # see below
```

`AI_ALLOWED_PROVIDERS` is the deployment's hard limit on where student text may go. No admin can exceed it. Unset, it means any provider outside production and **only `gemini` in production**. To use another provider in production, list it, for example `AI_ALLOWED_PROVIDERS=gemini,groq`.

In production, put keys in Secrets Manager (`infra/modules/sia/secrets.tf` creates `GEMINI_API_KEY`; add others there), or enter them through the admin API.

### Admin API: while the app runs

`super_admin` only; every change is in the audit log. All instances (API and worker) follow within 5 seconds.

| Route | Does |
|---|---|
| `GET /admin/ai` | providers, models, routes and health. Shows whether a key exists, never the key |
| `PUT /admin/ai/providers/:name` | set a key, limits, models, on/off; or register a new provider |
| `DELETE /admin/ai/providers/:name` | forget it, or undo the changes to a built-in one |
| `POST /admin/ai/providers/:name/test` | check address and key, list the models on offer |
| `PUT /admin/ai/routes/:capability` | choose model, settings and up to 3 fallbacks |
| `DELETE /admin/ai/routes/:capability` | back to the environment's default |
| `GET /admin/ai/usage?days=30` | requests, failures, tokens, latency, estimated cost |
| `/admin/ai/embeddings...` | change the embedding model ([below](#changing-the-embedding-model)) |
| `/admin/ai-model` | the older, shorter form of the chat route; still works |

Example, chat on Groq with Gemini as a fallback:

```http
PUT /api/v1/admin/ai/providers/groq
{ "apiKey": "...", "models": [{ "name": "<model>", "capabilities": ["chat"],
    "features": { "streaming": true, "structuredOutput": "json_object", "contextTokens": 131072 },
    "price": { "inputPerMillion": 0.1, "outputPerMillion": 0.3 } }] }

PUT /api/v1/admin/ai/routes/chat
{ "provider": "groq", "model": "<model>", "parameters": { "temperature": 0.2 },
  "fallbacks": [{ "provider": "gemini", "model": "gemini-2.5-flash" }] }
```

Saving a route calls the provider first and answers 409 with the reason if it can't work. A provider that serves a capability can't be disabled, removed or lose that model until the route is moved.

Keys entered here are encrypted with `DATA_ENCRYPTION_KEY` and bound to the provider's name. Changing a provider's address deletes its key, so a key can't be redirected to another server. The address of a built-in provider is fixed.

## Reliability

- **Time limit** per provider: `timeoutMs`, else `LLM_TIMEOUT_MS` (`OLLAMA_TIMEOUT_MS` for Ollama).
- **One retry**, only for rate limits and unavailability, with growing random pauses or the provider's `Retry-After`. If that asks for more than 3 s, the call fails or falls back at once. Never after the first piece of a streamed answer, and never for speech or image generation, which could be charged twice.
- **Pause**: 5 failures in a row stop calls to that provider for 30 s. Each provider has its own state, so one failing leaves the others alone.
- **Limits**: `maxConcurrency` (8) and `requestsPerMinute`, counted per app instance, not across them.
- **Fallback**: only the models an admin listed, in order, and only when the provider can't serve (key, credit, rate limit, timeout, down, model gone). A refusal, a bad request or an unusable answer does *not* fall back: that would hide the problem. The call record says which model answered and that it was a fallback. Without a listed fallback there is none.
- **Embeddings never fall back.** Another model's vectors would give meaningless results.
- **Logs** hold our own wording of an error, never the provider's text, which can quote the prompt or the key.

## Usage and cost

`ai_usage` holds one row per day, capability, provider, model and task: requests, failures by kind, fallbacks, tokens, latency, cost. No text and no user ids. Every attempt counts, including failed ones.

Costs are estimates from the `price` set on the model, so a model without a price shows `null`, not 0. A provider reports no tokens for a failed call, so its cost is not included. Prices apply from when they are set.

## Changing the embedding model

Vectors of two models can't be compared, **even when they have the same size**. So each stored chunk records its *space*, `provider/model@dimensions#version`, and a search only looks at vectors of the space its question was embedded in. A mismatch finds nothing; it never returns wrong matches.

1. `POST /admin/ai/embeddings/reindex` `{ "provider", "model", "dimensions", "minScore"? }`. The worker embeds every chunk again, next to the existing vectors. Search keeps using the old model. This costs one embedding call per 32 chunks.
2. `GET /admin/ai/embeddings` until the new space is `ready` (`missing: 0`). If it stops, `lastError` says why; calling `reindex` again resumes where it stopped.
3. `POST /admin/ai/embeddings/activate` `{ "space" }`. Refused while anything is missing.
4. Check the answers (`pnpm run eval:rag`, `POST /admin/knowledge/search`). To go back, activate the previous space: new documents were added to it too.
5. `POST /admin/ai/embeddings/discard` `{ "space" }` deletes the vectors you no longer need. Until then each new document is embedded once per space kept.

`minScore` is the relevance threshold for that model. Scores aren't comparable between models, so tune it with `pnpm run eval:rag`; without it, 0.7 applies.

Changing `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL` or `EMBEDDING_DIMENSIONS` in the environment of a deployment that has documents, without re-indexing, makes them unfindable until re-indexed. The app logs a warning at startup.

**Vector indexes:** one per vector size, `knowledge_chunks_embedding_<dimensions>`, created on demand. Atlas limits the number of search indexes on small clusters.

**Upgrading from before this layer:** at the first start, existing chunks are labelled with the current model if their document names it and the size matches, otherwise `legacy:<model>` (never searched: re-index). The new index takes a moment to build; until then the assistant says it doesn't know. The old index `knowledge_chunks_embedding` is no longer used: delete it in Atlas once the new one is active.

## Adding a provider

**It speaks the OpenAI API:** no code. `PUT /admin/ai/providers/<name>` with `"adapter": "openai_compatible"`, its `baseUrl`, key and models. To make it built-in, add an entry to `provider-presets.ts` and its key to `env.schema.ts` and `LLM_ENV_KEYS`.

**It has its own API:**
1. Write `src/ai/adapters/<name>.ts` exporting a `ProviderAdapter`: a client per capability it has, and `check`. Only translate requests and replies. Throw `ProviderError` with the right kind; `providerFetch` and `providerJson` do it for you. No retries or time limits: the runner has them. Always validate structured output (`parseStructured`) and vector sizes (`checkVectors`).
2. Add it to `adapters/index.ts` and `provider-presets.ts`, and its key as above.
3. Test it against the stub server in `adapters/adapters.spec.ts`.

It then appears in the admin API and in the compatibility checks. No business code changes.

**A new capability:** add it to `CAPABILITIES` and `CapabilityClients`, its needs to `compatibility.ts`, and a method to `AiService`.
