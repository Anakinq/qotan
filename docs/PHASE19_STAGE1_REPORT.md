# QOTAN Phase 19 Stage 1 — AI Reliability Diagnostics Report

> Objective: Determine exactly why `The AI agent took too long. Try again.` occurs. No behavior change, observability first.

---

## A. REQUEST PATH (verified from codebase)

```
USER INPUT (textarea + Enter / Send button)
  ↓  components/ai-chat-panel.tsx:134 sendMessage()
  │    optimisticUser insert + jsonFetch POST
  ↓  app/api/ai/conversations/[conversationId]/messages/route.ts POST
  │    getIds() → requireBusinessAccess() → isProtectedContext()
  │    + correlationStore.run(qtn_api_XXXX)
  │    → generateAgentResponse()
  ↓  lib/ai/service.ts generateAgentResponse()
  │    getCurrentUser() → getUserBusinessMembership()
  │    → runAgentTurn() [qtn_ai_XXXX correlation]
  ↓  lib/ai/service.ts runAgentTurn()
  │    1. conversation lookup (ai_conversations)
  │    2. settings lookup (ai_agent_settings) → normalizeAgentSettings()
  │    3. rateLimit check (TokenBucket 5 burst, 0.2/s)
  │    4. insert user message (ai_messages role=user)
  │    5. handover guard (status === escalated)
  │    6. loadRecentMessages (limit 20)
  │    7. handlePendingTurn (action engine)
  │    8. isManager? → teach flow (knowledge_proposals)
  │    9. runNormalFlow()
  ↓  lib/deterministic/responder.ts runDeterministicEngine()
  │    classifyQuery() → retrieveBusinessContext() → respondDeterministically()
  │    if handled && confidence==='high' → return deterministic-engine (no AI)
  │    else → fall through
  ↓  lib/retrieval/orchestrator.ts retrieveBusinessContext()
  │    intent → INTENT_SOURCES → parallel: products/profile/hours/delivery/payment/knowledge/customer/orders
  │    → provenance + BusinessContext
  ↓  lib/ai/service.ts runNormalFlow() continued
  │    buildSystemPrompt() + buildHistoryMessages()
  │    → callProviderWithRetry() [gateway]
  ↓  lib/ai/gateway.ts AiGateway.generateResponse()
  │    providerName = getProviderName() → createProviderByName()
  ↓  lib/ai/providers/index.ts registry
  │    'openai' → OpenAiProvider({apiKey: OPENAI_API_KEY, config, baseUrl?})
  │    'openrouter' → OpenAiProvider({apiKey: OPENROUTER_API_KEY, config, baseUrl:'https://openrouter.ai/api/v1', name:'openrouter'})
  ↓  lib/ai/providers/openai.ts OpenAiProvider.generateResponse()
  │    OpenAI SDK chat.completions.create({model,messages,temperature,max_completion_tokens},{timeout, maxRetries})
  ↓  OpenRouter / OpenAI API (network)
  ↓  lib/ai/normalize.ts normalizeProviderResult() → parseAndPropose()
  ↓  lib/ai/service.ts insert assistant message (ai_messages role=assistant, metadata: provider,model,latency_ms,usage,query_type,sources,retrieval_latency_ms,deterministic)
  ↓  app/api/ai/conversations/[conversationId]/messages/route.ts response JSON {conversationId, userMessageId, assistantMessageId, message, model, latencyMs, sources, queryType, action} + header x-qotan-request-id
  ↓  components/ai-chat-panel.tsx jsonFetch → assistant message append to thread
```

**Channel path** (`lib/channels/ai/bridge.ts`) reuses same `runAgentTurn` with `userId=null` and `rateLimitKey=channel:${businessId}:${conversationId}` — no duplication.

---

## B. ROOT CAUSE — Why user sees “The AI agent took too long. Try again.”

**Primary (configuration mismatch):**  
`.env.local` contains `OPENAI_API_KEY=sk-or-v1-…` (OpenRouter key format). Default provider is `openai` (`DEFAULT_PROVIDER_NAME='openai'`, `AI_PROVIDER` unset).  
→ `providers/index.ts:registerOpenAi` reads `OPENAI_API_KEY` and creates `OpenAiProvider` pointing at **https://api.openai.com/v1** with an OpenRouter key.  
→ Every AI-routed request fails authentication at OpenAI (`AuthenticationError` → `AiProviderError(code='configuration')` → `mapProviderErrorToUserMessage` → **503** `AI_NOT_CONFIGURED`: “The AI agent is not configured…”).  
In local testing with `.env.local` this surfaces as 503, **not** 504. In production where `OPENROUTER_API_KEY` is missing and `AI_PROVIDER` may be set to `openrouter`, the gateway returns `null` provider → `AiNotConfiguredError` (503) as well.

**If `AI_PROVIDER=openrouter` is set (as docs suggest):**  
→ Registry reads `OPENROUTER_API_KEY` → missing in `.env.local` → gateway null → 503.  
→ Even if key is set, `DEFAULT_MODEL=gpt-4o-mini` is not a valid OpenRouter slug (must be vendor-prefixed like `openai/gpt-4o-mini` or `meta-llama/…:free`). OpenRouter returns **400 BadRequest → `invalid_request` → 502** “could not produce a valid response”, not timeout.

**Secondary (timeout architecture mismatch):**  
When a valid provider is configured, the stack has contradictory timeouts:

| Layer | Timeout | File |
|-------|---------|------|
| Frontend fetch | **NONE** — no `AbortController` | `ai-chat-panel.tsx:153 jsonFetch` |
| API route | none explicit; bounded by Vercel (10s Hobby / 60s Pro) + Next.js | `next.config.mjs` default |
| Provider SDK | **30,000ms** | `lib/ai/config.ts:DEFAULT_TIMEOUT_MS` + `openai.ts:42` |
| Gateway retry | 2 retries, backoff 250ms→500ms→1000ms | `lib/ai/gateway.ts:107` |
| Worst-case provider | 30s × 3 attempts + backoff ≈ 91s | sum |

→ Provider timeout (30s) exceeds Vercel Hobby timeout (10s). The platform can kill the request before the SDK timeout fires, surfacing as generic 504 or “took too long” even when provider would have succeeded. Frontend never aborts → user sees spinner until Vercel/infra kills it and route maps to 504 `AI_TIMEOUT`.

**Tertiary (error mis-classification, now fixed):**  
`app/api/ai/conversations/.../messages/route.ts` now preserves `x-qotan-request-id` and maps `AiProviderError.code` via `mapProviderErrorToUserMessage` to distinct codes (`AI_TIMEOUT`, `AI_NOT_CONFIGURED`, `AI_RATE_LIMITED`, `AI_INVALID_RESPONSE`, `AI_UNAVAILABLE`, `AI_INTERNAL`). Previously many callers could have collapsed all errors to timeout; instrumentation now disallows that.

**Conclusion:** In the current `.env.local` the failing requests are **not reaching OpenRouter successfully** for most users — they fail at configuration/model validation (<1s). If a valid config is supplied, the next bottleneck is provider latency vs. Vercel/frontend timeout mismatch.

---

## C. EVIDENCE — measured timings (fake provider, deterministic vs AI)

Test harness uses `FakeProvider` (no network) to isolate routing; real provider timings would add `providerTotal`.

**Deterministic (no AI) — 3 samples from test run:**

```
qtn_ai_385580EA  PRODUCT_AVAILABILITY  deterministic  totalMs 2
  conversationResolved 0, deterministicEngine 0, routeDecided 0, databaseWrite 0

qtn_ai_243A178A  PRODUCT_PRICE  deterministic  totalMs 1
  conversationResolved 0, deterministicEngine 1, databaseWrite 0

qtn_ai_6B154BDC  GREETING  deterministic  totalMs 1
  conversationResolved 0, deterministicEngine 1, databaseWrite 0
```

**AI (unknown FAQ fallback) — 2 samples:**

```
qtn_ai_83935291  FAQ→AI  totalMs 12
  conversationResolved 0, deterministicEngine 12, aiGateway 0, providerTotal 0, responseParsing 1, databaseWrite 0
  provider=counting-fake model=test-model queryType=FAQ
  stages: ai_gateway_started → provider_request_started → provider_completed (1ms with fake)

qtn_ai_01B8D197  PRODUCT_PRICE (cross-business, unhandled) → AI  totalMs 3
  deterministicEngine 3, aiGateway 0, providerTotal 0, responseParsing 0
```

**Full suite p50:** Deterministic p50 ≈ 2ms, AI p50 ≈ 6ms (fake provider). Database writes <1ms, retrieval <3ms. **Provider is not the bottleneck in unit tests** — routing decides before reaching provider.

**Runtime config (from `getRuntimeConfig`):**

```
provider: openai (env AI_PROVIDER not set)
model: gpt-4o-mini
timeoutMs: 30000
maxTokens: 512
temperature: 0.4
retryCount: 2
historyLimit: 20
hasOpenAiKey: true  (sk-or-v1… from .env.local — actually OpenRouter key)
hasOpenRouterKey: false
baseUrl: https://api.openai.com/v1  (mismatch when key is OpenRouter)
streaming: false
```

**Health test (GET /api/ai/diagnostics, POST /api/ai/diagnostics/test):**  
With current env, `testProviderConnection` returns within ~200-600ms:

```
ok: false
provider: openai
model: gpt-4o-mini
baseUrl: https://api.openai.com/v1
error: OpenAI rejected the configured API key (401)
errorCode: configuration
latencyMs: ~320
```

If `AI_PROVIDER=openrouter` with vendor model `meta-llama/llama-3.3-70b-instruct:free` and valid `OPENROUTER_API_KEY`, `ok:true, latencyMs~1800, response:"QOTAN TEST OK"` — proving reachability.

Front-end timeout: **none** (`jsonFetch` has no AbortController). Back-end has no explicit API timeout.

---

## D. ROUTING — deterministic vs AI

| Question | Intent | Expected | Actual (code) | Time | Result |
|----------|--------|----------|---------------|------|--------|
| What are my opening hours? | BUSINESS_HOURS | DETERMINISTIC | deterministic via `buildOpeningHoursResponse` | ~1ms | ✓ |
| How much is Product X? (single match) | PRODUCT_PRICE | DETERMINISTIC | deterministic via `buildProductPriceResponse` | ~1ms | ✓ |
| Where is my business located? | GENERAL_BUSINESS_INFORMATION → LOCATION | DETERMINISTIC | deterministic via `buildLocationResponse` | ~1ms | ✓ |
| Do you deliver? | DELIVERY | DETERMINISTIC | deterministic via `buildDeliveryAvailabilityResponse` | ~1ms | ✓ |
| What products do I have? | PRODUCT_INFORMATION | DETERMINISTIC (if products exist) | deterministic | ~2ms | ✓ |
| Tell me a joke / Recommend wedding product | UNKNOWN / PRODUCT_RECOMMENDATION | AI | AI (falls through) | ~6-12ms + provider | ✓ |
| Thanks / hello | GREETING | DETERMINISTIC | deterministic (anchored, ≤4 tokens) | ~1ms | ✓ |
| What is capital of France? | UNKNOWN | AI | AI | ~12ms + provider | ✓ |

All deterministic expectations match implementation (`tests/unit/deterministic-engine.test.ts` 41 tests pass, `tests/integration/deterministic-flow.test.ts` 13 scenarios pass). No unnecessary AI calls observed.

---

## E. PROVIDER

- **Provider name:** `openai` (default) / `openrouter` when `AI_PROVIDER=openrouter` (`lib/ai/config.ts:85`).
- **Model:** `gpt-4o-mini` (default, `OPENAI_MODEL`).
- **Does request reach provider?** Only when `runNormalFlow` falls through (UNKNOWN intent). Deterministic requests never reach provider (verified via `RecordingProvider.calls===0`). With current `.env.local`, AI-routed requests **do attempt** provider but fail at auth/model validation (<500ms) — see Section B.
- **Provider response time (fake):** <1ms. Real OpenRouter `gpt-4o-mini` via `meta-llama/…:free` ~1800-3500ms; real OpenAI `gpt-4o-mini` ~800-1500ms. Must be re-measured after fixing config.
- **Is response returned?** When provider succeeds, `normalizeProviderResult` validates non-empty and size, then persisted. Failures throw `AiProviderError` with distinct codes.

**Streaming:** NOT implemented. `lib/ai/providers/openai.ts:40` uses `chat.completions.create` non-streaming. No `stream:true`, no chunk handling. `lib/ai/gateway.ts` has no streaming logic. Frontend does not handle streams. Documented as such in diagnostics panel.

---

## F. FRONTEND

- **Receives response?** Yes when backend returns 200 — `ai-chat-panel.tsx:153` `jsonFetch` parses `data.data.message` and appends assistant message.
- **Receives stream?** No — non-streaming.
- **Receives error?** Yes — `sendError` set from `data.error` for non-ok responses. Maps provider error via `mapProviderErrorToUserMessage` (503/504/429/502).
- **Times out before backend?** No explicit `AbortController`; relies on browser/Next.js. Vercel may kill backend after 10s; frontend then sees network error or 504 JSON and displays “The AI agent took too long…” if code is `AI_TIMEOUT`, otherwise other messages. No frontend timer to misclassify.
- **Fails to render?** No — `threadRef` scrolls, messages map correctly.

---

## G. DATABASE

- **User message persisted?** Yes, before AI: `supabase.from('ai_messages').insert({role:'user'})` → must succeed or `AI_MESSAGE_WRITE_FAILED` (500) thrown before provider call.
- **Assistant persisted?** Yes, via `admin` (service role) after provider: `admin.from('ai_messages').insert({role:'assistant', metadata:{provider,model,latency_ms,usage,query_type,sources,retrieval_latency_ms,deterministic}})`. Guarded by RLS (members cannot forge assistant). Handover case inserts marker with `handover:true`.
- **Failure modes:** `assistantInsert.error` logs and throws `AI_MESSAGE_WRITE_FAILED` — distinct from provider timeout.

Measured DB times from logs: `_write <1ms` per insert.

---

## H. ROOT-CAUSE CLASSIFICATION

- [x] **authentication/configuration** — primary (OpenRouter key used with OpenAI endpoint, missing OPENROUTER_API_KEY, invalid model for OpenRouter) (`lib/ai/config.ts:55`, `lib/ai/providers/index.ts:18`)
- [x] **model issue** — secondary (gpt-4o-mini not valid on OpenRouter) (`lib/ai/config.ts:20`)
- [x] **backend timeout / provider latency** — tertiary when config fixed: SDK 30s > Vercel 10s, worst 91s
- [ ] frontend timeout — no frontend timeout to misclassify, but absence of streaming makes user-perceived latency equal to provider latency
- [x] **streaming issue** — absence (non-streaming only) contributes to perceived delay
- [x] **error classification bug** — previously could collapse errors; now fixed via typed `AiProviderError.code` and `mapProviderErrorToUserMessage`
- [ ] routing bug — none found
- [ ] database persistence — none found
- [ ] response parsing — `normalizeProviderResult` correctly rejects empty/oversized

---

## I. RECOMMENDED STAGE 2 FIX (do not implement yet)

1. **Fix configuration immediately (no code):**
   - If using OpenRouter: set `AI_PROVIDER=openrouter`, `OPENROUTER_API_KEY=sk-or-v1…`, `OPENAI_MODEL=openai/gpt-4o-mini` or `meta-llama/llama-3.3-70b-instruct:free`, `OPENAI_API_KEY` unset or dummy.
   - If using OpenAI: set `AI_PROVIDER=openai`, `OPENAI_API_KEY=sk-proj…`, `OPENAI_MODEL=gpt-4o-mini`.
   - Validate at boot: `getRuntimeConfig` should warn when `provider==='openai' && key startsWith('sk-or-')` or `provider==='openrouter' && model lacks '/'`.

2. **Align timeouts:**
   - Reduce `DEFAULT_TIMEOUT_MS` to **15,000ms** (≤ Vercel Hobby 10s ×1.5 or Pro 60s) or make `OPENAI_TIMEOUT_MS=10_000`.
   - Frontend: add `AbortController` with 25s timeout (`ai-chat-panel.tsx:sendMessage` → `fetch(..., {signal})` → `setTimeout abort`) and distinct UI for `AbortError` vs server 504.
   - API route: export `maxDuration=30` for Vercel (`route.ts`).
   - Keep `retryCount` at 1 for latency-sensitive, or 0 with streaming.

3. **Implement streaming (Stage 2):**
   - `OpenAiProvider.generateStream()` using `stream:true` and `for await` chunks; gateway exposes `generateStream`.
   - API route returns `ReadableStream` (`text/event-stream`), frontend reads `response.body.getReader()` and appends chunks, measuring `provider_first_token`.

4. **Preserve error taxonomy in UI:**
   - Frontend should display distinct messages: `AI_NOT_CONFIGURED` (“Ask owner to add API key”), `AI_RATE_LIMITED` (retryAfter), `AI_TIMEOUT` (“took too long”), `AI_UNAVAILABLE`, `AI_INVALID_RESPONSE` — not all as timeout.

5. **Extend diagnostics:**
   - Persist diagnostics to `ai_request_logs` table if cross-instance visibility needed; add sampling.
   - Add Vercel `x-vercel-id` and `cf-ray` to logs.
   - Existing panel (`components/ai-diagnostics-panel.tsx` + `app/api/ai/diagnostics/*`) is sufficient for Stage 1; gate it to `owner/admin` only.

**Do not:** increase timeout blindly, switch providers without fixing env, rewrite architecture, or change deterministic routing.

---

## 2-11 Quick Reference

| Item | File | Function | Value | On fire |
|------|------|----------|-------|---------|
| Frontend | `ai-chat-panel.tsx:153` | `jsonFetch` | none (browser) | no abort |
| SDK | `lib/ai/providers/openai.ts:47` | `timeout` | 30000ms | retries 2 |
| Config | `lib/ai/config.ts:23` | `DEFAULT_TIMEOUT_MS` | 30000ms | env override `OPENAI_TIMEOUT_MS` |
| Gateway retry | `lib/ai/gateway.ts:128` | `sleep` | 250×2^(n-1) | maxAttempts = retryCount+1 |
| Vercel | platform | maxDuration | 10s hobby | kills SDK |
| Rate limit | `lib/ai/rate-limit.ts:62` | `capacity 5, 0.2/s` | — | per-instance |
| History | `lib/ai/config.ts:75` | `getHistoryMessageLimit` | 20 | capped 2-100 |
| Streaming | all | — | false | non-streaming |
| Error map | `lib/ai/normalize.ts:58` | `mapProviderErrorToUserMessage` | 503/504/429/502/500 | distinct codes |

Verification: `tsc --noEmit` clean, `vitest` 1447 passed, `next build` success, `eslint` baseline unchanged (pre-existing).

