# QOTAN — Decision Log

Autonomous decisions made while executing `OPENCODE_MASTER_PLAN.md`. Newest first.

---

## D-2026-10-10-05 — Strict version of "confirm .env* files are gitignored"
**Context:** `.gitignore` only ignored `.env*.local`; a bare `.env` or `.env.production` would have been tracked.
**Decision:** Hardened `.gitignore` to ignore `.env`, `.env*.local`, and `.env.*`, with a negation `!.env.example` so the documented template stays tracked. No secret values were read or copied.

## D-2026-10-10-04 — `no-unused-vars` fix strategy
**Context:** 75 ESLint errors under `--max-warnings=0` — 65 `no-unused-vars` plus 10 others (`no-undef` for `React`/`EventListener`, `no-empty`).
**Decision:** Never disable a rule. Remove genuinely dead imports/variables/interfaces. For parameters that are part of a public signature and intentionally unused, rename to the repo's allowed `_`-prefixed form (eslint config already permits `^_`). For `no-undef` on `React.*` type references, import the specific type from `react` (`ReactNode`, `FormEvent`). For `EventListener`, drop the unnecessary cast. For `no-empty`, add an explanatory comment inside the block (ESLint treats a commented block as non-empty). The master-plan task named only `no-unused-vars`, but the lint gate cannot pass with the other 10 present, so all 75 were cleared.

## D-2026-10-10-03 — `1.1` failing test: test was wrong, not the code
**Context:** `tests/integration/product-intelligence-route.test.ts:314` expected segment `'active'` but got `['inactive','at_risk']`.
**Decision:** The **test** was wrong. `lib/customers/segmentation.ts` defines `activeWindowDays: 90` and correctly classifies a last purchase older than 90 days as `inactive`/`at_risk`. The test hard-coded order dates in July 2026, so it silently aged out of the active window as wall-clock time advanced (today = 2026-10-10). Fixed the test to compute purchase dates relative to `Date.now()`. Code was correct and unchanged.

## D-2026-10-10-02 — Branching
**Context:** Rule 2 requires a `qotan-launch-prep` branch and that all pre-existing uncommitted work be committed first.
**Decision:** The pre-existing working tree was already committed on `master` in five logical commits (Whapi channel, AI agent loop, retrieval sub-intent, semantic/deps, audit doc). Created `qotan-launch-prep` from that clean state. All subsequent task commits land on `qotan-launch-prep`. No pushes, no history rewrites.

## D-2026-10-10-01 — Placeholder NGN prices
**Context:** Task 3.3 will seed subscription plans but real pricing is a business decision.
**Decision:** Use clearly-labelled placeholder NGN prices in the migration, flagged here and in the owner UI/comment so the operator can edit before launch. No live Paystack calls.
