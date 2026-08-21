/**
 * Re-export OpenAI provider from the providers directory.
 * Kept for backward compatibility — existing imports and tests use this path.
 */

export { OpenAiProvider, mapOpenAiError } from '@/lib/ai/providers/openai'
