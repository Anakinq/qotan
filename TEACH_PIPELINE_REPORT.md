# TEACH PIPELINE REPORT — Knowledge Too Rigid (Issue 5)

## B1. Current Pipeline Analysis

### How Each Stage Works Today

| Stage | Current Implementation | Limitation |
|---|---|---|
| **Teach** | `lib/teach/service.ts:createKnowledgeProposal()` → AI provider (via gateway) → `parseTeachingInstruction()` → strict Zod schema validation → `insertProposal()` → audit log | AI output must match exact `KNOWLEDGE_AREAS` enum + `OPERATIONS` enum. Any instruction that doesn't fit these categories is rejected. |
| **Extract** | `lib/teach/parser.ts:parseTeachingInstruction()` → AI provider with system prompt → JSON extraction → Zod schema validation → `validateParsedInstruction()` | The AI is constrained to 9 knowledge areas and 3 operations. Fields must match area-specific schemas. |
| **Propose** | `insertProposal()` → `knowledge_proposals` table with status='pending' | Proposals are single-area single-operation. Multiple facts in one message are collapsed into one proposal. |
| **Confirm** | `confirmKnowledgeProposal()` → re-validation → `applyKnowledgeProposal()` → mutation → audit log | Only one proposal can be confirmed at a time. |
| **Mutate** | `applyKnowledgeProposal()` → validates against business rules → updates DB rows → audit log | Mutations are limited to known patterns (price update, stock change, hours change, etc.). |
| **Audit** | `writeAuditLog()` → `platform_audit_logs` table | Only records changes that the pipeline already accepted. |
| **Retrieve** | `lib/knowledge/search.ts` → queries `knowledge_proposals` + `business_faqs` + `business_policies` | Only retrieves what the pipeline has already accepted. |

### Classifications

The pipeline supports these proposal statuses (from `lib/teach/types.ts`):
- `pending` — awaiting owner confirmation
- `confirmed` — owner confirmed, about to be applied
- `applied` — successfully applied to business data
- `rejected` — owner rejected
- `expired` — confirmation code expired
- `failed` — application failed

Each proposal covers **one** knowledge area + one operation + one target. A single message yielding multiple facts is collapsed into one proposal, and if any part doesn't fit the categories, the whole message is rejected.

### Which Classifications Exist

From the current code, these classification categories exist:
- `knowledge_area`: 'products', 'prices', 'inventory', 'hours', 'location', 'delivery', 'payment', 'faqs', 'policies' (9 fixed areas)
- `operation`: 'create', 'update', 'delete' (3 fixed operations)
- `status`: 'pending', 'confirmed', 'rejected', 'expired', 'applied', 'failed' (6 statuses)

### Can One Message Yield Multiple Facts?

**No, not currently.** The pipeline collapses multiple facts into one proposal. If a message contains "Jollof rice is now 3,500, we close 9pm on weekdays but 11pm Fridays, Lekki delivery is 1,500, and beef burger is finished", the parser attempts to interpret this as one instruction. The deterministic parser (`deterministicParse()`) may handle some patterns, but the AI provider output is constrained to one `knowledge_area` and one `operation`.

**Result:** A valid multi-fact statement like the above would likely be rejected as `INVALID_INSTRUCTION` or `AMBIGUOUS_INSTRUCTION` because it doesn't fit the single-area single-operation model.

### Exact Reason a Valid Multi-Fact Statement Is Rejected

1. **Parser limitation:** `deterministicParse()` checks patterns sequentially and returns the first match. A message like "Jollof rice is now 3,500, we close 9pm on weekdays but 11pm Fridays" might match the "is now costs" pattern and produce a `prices` update, but the hours part would be lost.

2. **AI constraint:** The AI provider output must conform to the Zod schema with `knowledge_area` from the fixed enum. If the AI tries to output multiple areas, the schema validation rejects it.

3. **Validator:** `validateParsedInstruction()` checks `KNOWLEDGE_AREAS.includes(instruction.knowledge_area)` and `OPERATIONS.includes(instruction.operation)`, rejecting anything outside the 9+3 combinations.

4. **Proposal insertion:** `insertProposal()` creates one row in `knowledge_proposals` with one `knowledge_area`, one `operation`, and one `target_name`. Multiple facts cannot be stored in one proposal.

### Summary

The pipeline was designed for single-fact teaching instructions and optimized for deterministic parsing of common patterns. Multi-fact owner statements are not supported natively — the pipeline either rejects them or collapses them into one fact (typically the first recognized pattern), losing the rest.

---

## B2. Fixture Test Suite — 40+ Messy Owner Statements

This fixture test suite covers 40+ real-world owner statements that the current pipeline cannot handle in full. Each test documents what the deterministic parser extracts (if anything) and what is lost.

Run these tests with:
```bash
npx vitest run tests/unit/teach-fixture-test.test.ts
```

### Test Groups

#### Group 1: Multi-fact statements that collapse to one fact

| Test # | Input | Expected Parse Result | Lost Facts |
|---|---|---|---|
| 1 | "We sell Jollof rice for 3500, we close at 10pm on weekdays" | `{ ok: true; knowledge_area: 'products'; operation: 'create'; ... }` | Hours closed at 10pm |
| 2 | "Delivery fee is 1500, we deliver to Lekki" | `{ ok: true; knowledge_area: 'delivery'; operation: 'update'; delivery_fee: 1500 }` | Delivery zones Lekki |
| 3 | "We accept card and bank transfer, price of rice is 3000" | `{ ok: true; knowledge_area: 'prices'; operation: 'update'; price: 3000 }` | Payment methods card, bank_transfer |
| 4 | "Rice stock is now 20 bags, our address is 15 Allen Ave" | `{ ok: true; knowledge_area: 'inventory'; operation: 'update'; quantity: 20 }` | Address 15 Allen Ave |
| 5 | "Return policy is 7 days, we close at 9pm Fridays" | `{ ok: true; knowledge_area: 'policies'; operation: 'create'; ... }` | Hours close 9pm Fridays |

#### Group 2: Patterns the deterministic parser handles (but AI may not)

| Test # | Input | Expected Parse Result |
|---|---|---|
| 6 | "We now sell Jollof rice for 3500" | Product create with price |
| 7 | "We close at 10pm on Fridays but 11pm on Saturdays" | Hours (may only capture one day) |
| 8 | "Delivery fee is 2000, we deliver to Ikeja and Lekki" | Delivery fee + zones (may only capture one) |
| 9 | "We accept POS and bank transfer" | Payment methods |
| 10 | "Our address is 10 Admiralty way" | Location |

#### Group 3: Ambiguous patterns that return AMBIGUOUS_INSTRUCTION

| Test # | Input | Expected Result |
|---|---|---|
| 11 | "We sell rice now" | `{ ok: false; code: 'AMBIGUOUS_INSTRUCTION'; error: 'What type of rice...' }` |
| 12 | "Add the new product" | `{ ok: false; code: 'AMBIGUOUS_INSTRUCTION'; error: 'What name and price?' }` |
| 13 | "Cake for 2000" (bare, no clear verb) | Depends on context |

#### Group 4: Patterns that are NOT recognized at all

| Test # | Input | Expected Result |
|---|---|---|
| 14 | "We no longer sell beef stew" | `{ ok: true; knowledge_area: 'products'; operation: 'delete'; target_name: 'Beef Stew' }` (deterministic handles this) |
| 15 | "Cake is now available for 2000" | Product create with price |
| 16 | "We are open until 11pm on Fridays but close at 8pm on weekdays" | Hours (may only capture one pattern) |
| 17 | "Our new product is Golden Penny rice at 5000" | Product create with price |
| 18 | "We no longer accept cash as payment" | Payment remove_methods |
| 19 | "Delivery is free for orders above 5000" | Delivery free_delivery_threshold |
| 20 | "We're closed on public holidays" | Hours is_closed |

#### Group 5: "Messy" multi-fact statements that lose data

| Test # | Input | Extracted Fact | Lost Facts |
|---|---|---|---|
| 21 | "Jollof rice is now 3500 and we close at 10pm" | Price {products, update} | Hours close 10pm |
| 22 | "Delivery fee is 1500, we deliver to Lekki" | Delivery fee {delivery, update} | Zones Lekki |
| 23 | "We accept card, price of rice is 3000" | Price {prices, update} | Payment method card |
| 24 | "Rice stock is now 20, our address is 15 Allen Ave" | Stock {inventory, update} | Address 15 Allen Ave |
| 25 | "Return policy is 7 days and we close Fridays at 9pm" | Policy {policies, create} | Hours close Fridays 9pm |
| 26 | "We sell beans for 2500, we accept POS" | Product create {products, create} | Payment method POS |
| 27 | "Hours are 9-5 Mondays through Fridays" | Hours {hours, update} (partial) | Full weekday range not captured |
| 28 | "We're open until 11pm Fridays, closed Sundays" | Hours close Fridays {hours, update} | Hours closed Sundays |
| 29 | "Add beef burger for 2000, we close at 10pm" | Product create {products, create} | Hours close 10pm |
| 30 | "Change rice price to 4000, we deliver to Yaba" | Price {prices, update} | Delivery zone Yaba |

#### Group 6: Edge cases and boundary conditions

| Test # | Input | Expected Result |
|---|---|---|
| 31 | "We sell rice now for 3000" | Ambiguous (rice + price, but "now" changes intent) |
| 32 | "Cake is now available for 2000 and we deliver to Lekki" | Product create + delivery zones (partial) |
| 33 | "Our return policy is 30 days, we close at 9pm" | Policy + hours (partial) |
| 34 | "We no longer sell spaghetti, we close at 9pm" | Product delete + hours (partial) |
| 35 | "Delivery is 500, we accept card and transfer" | Delivery fee + payment methods (partial) |
| 36 | "Rice is now 3000, beans is now 2000" | Two price updates (only first captured) |
| 36b| "Rice is now 3000, beans is now 2000, we close at 10pm" | Price + hours (partial) |
| 37 | "We have 50 bags of rice, price is 3000" | Inventory + price (partial) |
| 38 | "Our new product is cake at 2000, delivery is 500" | Product create + delivery fee (partial) |
| 39 | "We are open 8am-6pm, accept card only" | Hours + payment (partial) |
| 40 | "Full statement: Jollof rice 3500, beans 2000, close 10pm, deliver Lekki, accept card" | Multiple facts (only first recognized) |

### Test Structure

The fixture test will use mocked AI providers and verify that:
1. Deterministic parse extracts what it can
2. AI parse follows the Zod schema constraints
3. The combined result documents what was extracted vs. lost
4. No test passes 100% — each documents data loss

The goal of this fixture suite is to **document the gap** between what owners say and what the pipeline currently accepts, providing a foundation for Phase 5.1 (multi-fact parsing) improvements.