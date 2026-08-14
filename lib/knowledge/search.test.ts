import { describe, expect, it } from 'vitest'

import { buildLikePattern, makeSnippet, searchBusinessKnowledge } from '@/lib/knowledge/search'

describe('buildLikePattern', () => {
  it('wraps the query in ILIKE wildcards', () => {
    expect(buildLikePattern('refund')).toBe('%refund%')
  })

  it('trims surrounding whitespace', () => {
    expect(buildLikePattern('  refund  ')).toBe('%refund%')
  })

  it('strips ILIKE wildcard characters to prevent injection', () => {
    expect(buildLikePattern('100%_discount\\deal')).toBe('%100discountdeal%')
  })
})

describe('makeSnippet', () => {
  it('returns the full text when shorter than the radius window', () => {
    expect(makeSnippet('Short answer', 'answer')).toBe('Short answer')
  })

  it('centers the snippet around the match', () => {
    const text = 'a '.repeat(100) + 'needle' + ' b'.repeat(100)
    const snippet = makeSnippet(text, 'needle')

    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.endsWith('…')).toBe(true)
    expect(snippet).toContain('needle')
  })

  it('collapses internal whitespace', () => {
    expect(makeSnippet('a   b\n\nc', 'b')).toBe('a b c')
  })

  it('returns empty for empty input', () => {
    expect(makeSnippet('', 'query')).toBe('')
  })

  it('falls back to a prefix window when the needle is absent', () => {
    const text = 'x'.repeat(500)
    const snippet = makeSnippet(text, 'missing')
    expect(snippet.length).toBe(121)
    expect(snippet.endsWith('…')).toBe(true)
  })
})

class FakeBuilder {
  calls: { method: string; args: unknown[] }[] = []

  then(resolve: (value: unknown) => void) {
    resolve({ data: [], error: null })
  }

  select(...args: unknown[]) {
    this.calls.push({ method: 'select', args })
    return this
  }

  eq(...args: unknown[]) {
    this.calls.push({ method: 'eq', args })
    return this
  }

  is(...args: unknown[]) {
    this.calls.push({ method: 'is', args })
    return this
  }

  or(...args: unknown[]) {
    this.calls.push({ method: 'or', args })
    return this
  }

  order(...args: unknown[]) {
    this.calls.push({ method: 'order', args })
    return this
  }

  limit(...args: unknown[]) {
    this.calls.push({ method: 'limit', args })
    return this
  }
}

describe('searchBusinessKnowledge', () => {
  it('scopes every surface to the business and returns results', async () => {
    const from = new Map<string, FakeBuilder>()
    const supabase = {
      from: (table: string) => {
        if (!from.has(table)) from.set(table, new FakeBuilder())
        return from.get(table)!
      },
    }

    const results = await searchBusinessKnowledge(supabase as never, { businessId: 'biz-1', query: 'refund', limit: 5 })

    expect(results).toEqual([])

    const [faqs, policies, chunks] = ['business_faqs', 'business_policies', 'knowledge_chunks'].map((t) => from.get(t)!)

    for (const builder of [faqs, policies, chunks]) {
      expect(builder.calls.some((c) => c.method === 'eq' && c.args[0] === 'business_id' && c.args[1] === 'biz-1')).toBe(true)
    }

    expect(faqs.calls.some((c) => c.method === 'eq' && c.args[0] === 'is_active' && c.args[1] === true)).toBe(true)
    expect(policies.calls.some((c) => c.method === 'eq' && c.args[0] === 'is_active' && c.args[1] === true)).toBe(true)
    expect(chunks.calls.some((c) => c.method === 'eq' && c.args[0] === 'knowledge_documents.status' && c.args[1] === 'ready')).toBe(true)
    expect(chunks.calls.some((c) => c.method === 'is' && c.args[0] === 'knowledge_documents.archived_at' && c.args[1] === null)).toBe(true)

    const orCall = faqs.calls.find((c) => c.method === 'or')
    expect(orCall?.args[0]).toBe('question.ilike.%refund%,answer.ilike.%refund%')
  })

  it('applies the default limit of 10', async () => {
    const from = new Map<string, FakeBuilder>()
    const supabase = {
      from: (table: string) => {
        if (!from.has(table)) from.set(table, new FakeBuilder())
        return from.get(table)!
      },
    }

    await searchBusinessKnowledge(supabase as never, { businessId: 'biz-1', query: 'hours' })

    for (const t of ['business_faqs', 'business_policies', 'knowledge_chunks']) {
      expect(from.get(t)!.calls.some((c) => c.method === 'limit' && c.args[0] === 10)).toBe(true)
    }
  })
})
