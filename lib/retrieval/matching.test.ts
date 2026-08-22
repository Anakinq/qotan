import { describe, expect, it } from 'vitest'

import {
  MAX_SEARCH_TERMS,
  escapeLikePattern,
  extractMeaningfulTerms,
  extractProductSearchTerms,
  scoreKnowledgeMatch,
  tokenize,
} from './matching'

describe('tokenize', () => {
  it('lowercases and splits normal sentences', () => {
    expect(tokenize('How much is Jollof Rice?')).toEqual(['how', 'much', 'is', 'jollof', 'rice'])
  })

  it('strips punctuation including question marks and commas', () => {
    expect(tokenize('Hello! Do you sell, jollof; rice?')).toEqual(['hello', 'do', 'you', 'sell', 'jollof', 'rice'])
  })

  it('handles uppercase input uniformly', () => {
    expect(tokenize('JOLLOF RICE')).toEqual(['jollof', 'rice'])
  })

  it('collapses apostrophes into the word', () => {
    expect(tokenize("What's the price of jollof?")).toEqual(['whats', 'the', 'price', 'of', 'jollof'])
  })

  it('keeps currency and percent markers', () => {
    expect(tokenize('Under ₦50,000 or 100% fresh')).toEqual(['under', '₦50', '000', 'or', '100%', 'fresh'])
  })

  it('returns an empty array for empty or meaningless input', () => {
    expect(tokenize('')).toEqual([])
    expect(tokenize('   ')).toEqual([])
    expect(tokenize('??? !!!')).toEqual([])
    expect(tokenize(undefined as unknown as string)).toEqual([])
    expect(tokenize(null as unknown as string)).toEqual([])
  })
})

describe('extractMeaningfulTerms', () => {
  it('removes conversational and question stopwords', () => {
    expect(extractMeaningfulTerms('What is the price of your jollof rice?')).toEqual(['price', 'jollof', 'rice'])
  })

  it('preserves domain words needed for knowledge matching', () => {
    const terms = extractMeaningfulTerms('Do you offer refunds and delivery?')
    expect(terms).toContain('refunds')
    expect(terms).toContain('delivery')
  })

  it('drops single-character tokens', () => {
    expect(extractMeaningfulTerms('I want a b big pack')).toEqual(['big', 'pack'])
  })

  it('deduplicates while preserving order', () => {
    expect(extractMeaningfulTerms('rice and jollof rice')).toEqual(['rice', 'jollof'])
  })

  it('bounds the number of terms', () => {
    const many = Array.from({ length: 20 }, (_, i) => `item${i}`).join(' ')
    expect(extractMeaningfulTerms(many)).toHaveLength(MAX_SEARCH_TERMS)
  })

  it('returns nothing for meaningless input', () => {
    expect(extractMeaningfulTerms('???')).toEqual([])
    expect(extractMeaningfulTerms('do you have it')).toEqual([])
    expect(extractMeaningfulTerms('')).toEqual([])
  })
})

describe('extractProductSearchTerms', () => {
  it('keeps product identity terms from natural questions', () => {
    expect(extractProductSearchTerms('How much is Jollof Rice?')).toEqual(['jollof', 'rice'])
    expect(extractProductSearchTerms("What's the price of Jollof Rice?")).toEqual(['jollof', 'rice'])
    expect(extractProductSearchTerms('Do you have Jollof Rice?')).toEqual(['jollof', 'rice'])
    expect(extractProductSearchTerms('Is Jollof Rice available?')).toEqual(['jollof', 'rice'])
    expect(extractProductSearchTerms('How many Jollof Rice do you have?')).toEqual(['jollof', 'rice'])
    expect(extractProductSearchTerms('Tell me about Jollof Rice')).toEqual(['jollof', 'rice'])
  })

  it('reduces partial names to their identity term', () => {
    expect(extractProductSearchTerms('How much is the jollof?')).toEqual(['jollof'])
  })

  it('drops intent vocabulary that cannot identify a product', () => {
    expect(extractProductSearchTerms('What is your refund policy?')).toEqual([])
    expect(extractProductSearchTerms('Which product would you recommend?')).toEqual([])
    expect(extractProductSearchTerms('Is there anything cheaper?')).toEqual([])
    expect(extractProductSearchTerms('How much is delivery?')).toEqual([])
  })

  it('never emits more than the bounded maximum', () => {
    const many = Array.from({ length: 15 }, (_, i) => `prod${i}`).join(' ')
    expect(extractProductSearchTerms(many)).toHaveLength(MAX_SEARCH_TERMS)
  })

  it('produces zero terms for greetings and small talk (no wildcard searches)', () => {
    expect(extractProductSearchTerms('Hello')).toEqual([])
    expect(extractProductSearchTerms('Thanks!')).toEqual([])
  })
})

describe('escapeLikePattern', () => {
  it('escapes percent signs', () => {
    expect(escapeLikePattern('100%')).toBe('100\\%')
  })

  it('escapes underscores', () => {
    expect(escapeLikePattern('a_b')).toBe('a\\_b')
  })

  it('escapes both wildcards in one term', () => {
    expect(escapeLikePattern('%a_b%')).toBe('\\%a\\_b\\%')
  })

  it('strips characters that break PostgREST or() filter syntax', () => {
    expect(escapeLikePattern('jollof,rice')).toBe('jollofrice')
    expect(escapeLikePattern('party(size)')).toBe('partysize')
    expect(escapeLikePattern('back\\slash')).toBe('backslash')
  })

  it('passes plain terms through unchanged', () => {
    expect(escapeLikePattern('jollof rice')).toBe('jollof rice')
    expect(escapeLikePattern('')).toBe('')
  })
})

describe('scoreKnowledgeMatch', () => {
  const item = { title: 'Refund Policy', content: 'We offer full refunds within 7 days of purchase.' }

  it('scores title matches above content matches', () => {
    const titleHit = scoreKnowledgeMatch(item, ['refund', 'policy'])
    const contentHit = scoreKnowledgeMatch(item, ['within', 'purchase'])
    expect(titleHit.score).toBeGreaterThan(contentHit.score)
    expect(titleHit.matchedTerms).toEqual(['refund', 'policy'])
  })

  it('awards a phrase bonus when all terms appear contiguously in the title', () => {
    const phrase = scoreKnowledgeMatch(item, ['refund', 'policy'])
    const separate = scoreKnowledgeMatch({ title: 'Policy on Refund', content: '' }, ['refund', 'policy'])
    expect(phrase.score).toBeGreaterThan(separate.score)
  })

  it('records which terms matched where', () => {
    const result = scoreKnowledgeMatch(item, ['refund', 'days', 'unrelated'])
    expect(result.matchedTerms).toEqual(['refund', 'days'])
  })

  it('scores zero when nothing matches', () => {
    expect(scoreKnowledgeMatch(item, ['pizza'])).toEqual({ score: 0, matchedTerms: [] })
    expect(scoreKnowledgeMatch(item, [])).toEqual({ score: 0, matchedTerms: [] })
  })
})
