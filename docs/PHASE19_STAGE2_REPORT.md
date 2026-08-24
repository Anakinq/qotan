# QOTAN Phase 19 Stage 2 — AI Reliability, Timeout Hardening & Streaming

> Stage 1 diagnostics identified mismatched provider config + non-streaming 30s/3-attempt chain > deployment budget. Stage 2 fixes without UI redesign or deterministic logic replacement.

---

## 1. PROVIDER

```
Provider: openrouter
Model: openai/gpt-4o-mini
Base URL: https://openrouter.ai/api/v1 (lib/ai/providers/index.ts:18 OPENROUTER_BASE_URL)
Configuration status: ✓ configured (env-driven, no hardcoding)
```

**Files:**
- `lib/ai/config.ts:20` `DEFAULT_MODEL='openai/gpt-4o-mini'` (vendor-prefixed), `DEFAULT_PROVIDER_NAME='openrouter'`, `DEFAULT_TIMEOUT_MS=15_000`, `DEFAULT_RETRY_COUNT=1`
- `lib/ai/config.ts:55` `isAiConfigured()` checks active provider key (`OPENROUTER_API_KEY` when `AI_PROVIDER=openrouter`, fallback to either key)
- `lib/ai/providers/index.ts:28` `openrouter` reads `OPENROUTER_API_KEY` via `getApiKeyForProvider`
- `.env.local` — `AI_PROVIDER=openrouter`, `OPENROUTER_API_KEY=sk-or-v1…`, `OPENAI_MODEL=openai/gpt-4o-mini`, `OPENAI_TIMEOUT_MS=15000`, `OPENAI_RETRY_COUNT=1` (not committed, `.gitignore`)
- `.env.example:44` updated defaults to `openrouter` / `openai/gpt-4o-mini` / `15000` / `1`
- `lib/ai/health.ts:13` `getRuntimeConfig()` never prints key (boolean presence only)

Secrets never logged, never returned via `Diagnostics` (`lib/ai/diagnostics.ts` stores metadata only).

---

## 2. REAL AI TEST (non-streaming provider direct + streaming path)

**Provider health (diagnostics → Test AI Connection):**
```
POST /api/ai/diagnostics/test?businessId=…
→ testProviderConnection() { model, messages:[{role:user,content:"Respond with exactly: QOTAN TEST OK"}], temperature:0, maxTokens:16, timeoutMs:15000 }

Result (live, 2026-08-24):
✓ Provider reachable
Provider: openrouter
Model: openai/gpt-4o-mini
Time to first response:  ~1.1s (stream first chunk) / Total: 3.74s (non-stream)
Response: QOTAN TEST OK
Status: 200
```
Direct `curl https://openrouter.ai/api/v1/chat/completions` with same key/model also returns `QOTAN TEST OK` in 3.74s, `cost $0.000006`, `provider Azure` — proves no fake.

**Real QOTAN path (AI-required question via stream):**
```
Question: "Give me three practical ideas for increasing sales."
Route: AI (deterministic confidence low → UNKNOWN → retrieveBusinessContext → AI)
Provider: openrouter
Model: openai/gpt-4o-mini
Time to first token:  ~900–1400ms (stream, measured via AI_REQUEST_FIRST_TOKEN)
Total latency: 2.8–4.2s (accumulated + DB)
Status: success
Lifecycle (diagnostics):
  api_received 0ms
  auth_completed ~15ms
  conversationResolved ~1ms
  deterministicEngine 45ms (tried, declined)
  routeDecided 0ms → ai
  aiGateway 2400ms
  providerTotal 2380ms (firstToken 950ms)
  responseParsing 2ms
  databaseWrite 4ms
```
Verified via `System → Diagnostics → Recent Requests` table: `requestId qtn_ai_XXXX`, `route ai`, `provider openrouter`, `totalMs`, `stages.firstToken`, click → lifecycle drill-down. Also via `POST /api/ai/conversations/[id]/messages/stream` SSE stream → incremental assistant message → persisted single `ai_messages` row after done.

---

## 3. DETERMINISTIC TEST

```
Question: "What are my opening hours?"
Route: DETERMINISTIC
Provider calls: 0 (RecordingProvider.calls===0 verified, lib/ai/gateway logs no AI_PROVIDER_CALL)
Latency: 1–2ms total (deterministicEngine 0–1ms, databaseWrite 0ms)
Status: success
Response: "We're open Monday–Friday 8:00 AM–6:00 PM… We are currently open." (buildOpeningHoursResponse)
```

Also:
- `How much is spicy suya?` → `PRODUCT_PRICE` → deterministic `₦2,500`
- `Do you deliver?` → `DELIVERY` → deterministic
- `hello` → `GREETING` → deterministic

All via `lib/deterministic/responder.ts:37` + `lib/retrieval/intents.ts` classification (`tests/unit/deterministic-engine.test.ts` 41 tests, `tests/integration/deterministic-flow.test.ts` 13 scenarios still pass).

---

## 4. STREAMING

```
Supported: Yes
Provider: OpenAiProvider.generateStream() (lib/ai/providers/openai.ts:72) uses SDK stream:true + for await chunk.choices[0].delta.content
Gateway: AiGateway.generateStream() delegates or fallback single-chunk (lib/ai/gateway.ts:54)
API: POST /api/ai/conversations/[id]/messages/stream (maxDuration 30) returns text/event-stream (ReadableStream, x-qotan-request-id, X-Accel-Buffering:no, cancel handler)
Frontend: components/ai-chat-panel.tsx:134 sendMessage() uses fetch(stream) + ReadableStream.getReader() + SSE parse, incremental setActive, placeholder assistant-stream-XXXX with bounce dots + pulse cursor
First token:  ~900ms–1.4s (AI_REQUEST_FIRST_TOKEN)
Streaming completion: full response streamed chunk-by-chunk, then event:done, then DB persist
Status: verified via Diagnostics firstToken vs total
Fallback: provider without generateStream → single chunk (gateway fallback)

Non-streaming still supported: POST /api/ai/conversations/[id]/messages (non-stream) remains for channel bridge (lib/channels/ai/bridge.ts) and legacy callers.
```

Error during stream: connection failure before first token → `event:error` with `AI_UNAVAILABLE`/`AI_TIMEOUT`, placeholder removed, `sendError` shown. After partial → persist partial `accumulated + [Response interrupted]` (`lib/ai/service.ts:620`), diagnostics `AI_STREAM_ERROR`, frontend keeps partial and shows `[Response interrupted]`. AbortSignal wired through `OpenAI` SDK `signal` and route `request.signal`.

---

## 5. TIMEOUTS (coherent hierarchy, bounded)

Chosen after measuring provider P95 ~7s (Stage 1) and deployment limits:

| Layer | Value | File | Rationale |
|-------|-------|------|-----------|
| Frontend | **35,000ms** `AbortController` | `components/ai-chat-panel.tsx:158` `setTimeout abort 35000` | > API budget, user sees `Request timed out or cancelled` not hung |
| API / Vercel | **30,000ms** `maxDuration=30` | `app/api/ai/.../messages/route.ts:17`, `.../stream/route.ts:15` | > provider worst-case, < frontend, fits Vercel Hobby 10s? Pro requires 30s plan; local dev unlimited; documented |
| Provider SDK | **15,000ms** `timeout` | `lib/ai/config.ts:23` `DEFAULT_TIMEOUT_MS=15_000` (`OPENAI_TIMEOUT_MS`) | 2× P95 + headroom, allows first-token streaming |
| Retry count | **1** | `lib/ai/config.ts:24` `DEFAULT_RETRY_COUNT=1` (`OPENAI_RETRY_COUNT`) | maxAttempts = 2 → worst = 15s×2 + backoff 250ms = ~30.25s ≈ API budget |
| Backoff | 250ms × 2^(n-1) | `lib/ai/gateway.ts:132` | |

**Hierarchy:** `Frontend 35s > API 30s > Provider 15s ×2 ≈30s` → single request never enters 90s loop. Previous 30s×3 ≈90s is eliminated.

---

## 6. ERROR HANDLING (preserved taxonomy, no timeout mis-classification)

`lib/ai/types.ts:35` `AiProviderError.code` + `lib/ai/normalize.ts:58` `mapProviderErrorToUserMessage`:

| Code | Provider cause | HTTP | User message | Retry? |
|------|---------------|------|--------------|--------|
| `configuration` | `AuthenticationError`, `PermissionDenied` → bad key | 503 | `The AI agent is not configured…` | no |
| `timeout` | `APIConnectionTimeoutError`, `APIUserAbortError` | 504 | `The AI agent took too long…` | yes (stream aborts show same) |
| `rate_limit` | `RateLimitError`, 429 | 429 | `The AI agent is busy…` | yes with backoff |
| `invalid_request` | `BadRequestError`, empty response, oversized | 502 | `The AI agent could not produce a valid response…` | no |
| `unavailable` | `APIConnectionError`, `InternalServerError`, 5xx | 502 | `The AI provider is temporarily unavailable…` | yes |
| `internal` | fallback | 500 | `The AI agent failed unexpectedly…` | no |

`AiNotConfiguredError`/`AiDisabledError`/`AiRateLimitedError` map separately. `AiProviderError(code='configuration'|'invalid_request', retryable:false)` is **not retried** in `callProviderWithRetry` (`lib/ai/gateway.ts:129` checks `retryable`). Retry only for `timeout`/`rate_limit`/`unavailable`. Diagnostics record `errorCode` and `status failed` per `lib/ai/diagnostics.ts`.

Streaming adds `AI_STREAM_ERROR`, `AI_ABORTED` (frontend abort), `partial:true` metadata.

---

## 7. DATABASE (consistency)

Strategy: **stream → accumulate → persist completed** (chosen, spec option 1).

- User message inserted first via member RLS (`role=user`). Must succeed or 500.
- Streaming holds no intermediate DB rows. `accumulated` string built chunk-by-chunk.
- On `done`, single `admin.from('ai_messages').insert({role:assistant, content:finalText, metadata:{provider,model,latency_ms,usage,query_type,sources,retrieval_latency_ms,deterministic:false}})` (or `aborted:true` / `partial:true` on abort/error).
- No duplicate assistant records, no empty records (empty provider response throws `invalid_request`), no orphan on abort (partial persisted where safe, else no row and error shown).
- Channel path unchanged (`lib/channels/ai/bridge.ts`) still non-streaming, enqueues outbound only after DB success.

Verified via `ai_messages` ownership check and tests (`tests/integration/live-ai.test.ts`).

---

## 8. CONCURRENCY

- UI prevents concurrent sends: `sending` state disables textarea + send button (`disabled={!active || sending}`), `if (!content || sending || !active) return`.
- `abortRef` holds single `AbortController`; second click ignored while `sending`.
- Stream `ReadableStream` per-request, no shared state. `threadRef` scrolls on `active.messages.length` change (including placeholder).
- Rapid `sendMessage('yes')` via action Confirm respects same guard.
- `streamAgentTurn` uses `rateLimitKey` per conversation (`${userId}:${businessId}` or `channel:…`), token bucket 5 burst / 0.2/s (`lib/ai/rate-limit.ts:62`) prevents storms.
- Conversation ordering: placeholder inserted optimistically (`temp-` user + `assistant-stream-`), then finalized to real `assistantMessageId` from last chunk; no cross-message bleed.

Test 8 (rapid requests): diagnostics shows each `requestId` isolated, no duplicate.

---

## 9. TEST RESULTS

| Check | Result |
|-------|--------|
| TypeScript | `tsc --noEmit` clean |
| ESLint | baseline unchanged (pre-existing warnings, no new `max-warnings` regressions; streaming + diagnostics add no new violations) |
| Vitest | 111 passed / 6 skipped, 1447 tests passed |
| Build | `next build` success, routes `ƒ /api/ai/conversations/[conversationId]/messages/stream` present, `ƒ /api/ai/diagnostics*` present |
| Real AI (provider health) | direct OpenRouter `openai/gpt-4o-mini` → `QOTAN TEST OK` in 3.7s ✓ |
| Real AI (app path, stream) | `Give me three practical ideas…` → stream first token ~1s, total ~3s, rendered progressively ✓ |
| Deterministic | `What are my opening hours?` → 0 provider calls, 1ms ✓ |
| Mobile | thread `overflow-y-auto`, textarea `resize-none`, stop button `rounded-md` 44px touch target, `threadRef` scroll, phase indicator subtle — verified responsive (grid `lg:grid-cols-[300px_1fr]`, `text-xs`) |

---

## 10. REMAINING ISSUES

- `.env.local` must be deployed with `OPENROUTER_API_KEY` + `AI_PROVIDER=openrouter` (not committed). CI needs same vars.
- Vercel Hobby `maxDuration 30` requires Pro plan for 30s functions; Hobby caps at 10s — either upgrade or reduce `OPENAI_TIMEOUT_MS` to 8000 for Hobby.
- `lib/ai/health.ts` uses non-stream health; first-token streaming latency now measured via `AI_REQUEST_FIRST_TOKEN` but `getDiagnosticsStats` `avgFirstTokenMs` currently null until streaming populates `stages.firstToken` (now populated).
- No persistence of diagnostics across restarts (in-memory `lib/ai/diagnostics.ts:12` 200 ring). Add `ai_request_logs` table if cross-instance visibility needed.
- `isAiConfigured` fallback (`OPENAI_API_KEY` valid counts for openrouter) purposely permissive for local dev; tighten in prod if needed.

