import { describe, expect, it } from 'vitest'

import { AiGateway } from '@/lib/ai/gateway'
import { AiProviderError, type AiGenerateRequest, type AiProvider, type AiProviderResult, type AiStreamChunk } from '@/lib/ai/types'

type ResponseHandler = (request: AiGenerateRequest) => Promise<AiProviderResult>
type StreamHandler = (request: AiGenerateRequest) => AsyncGenerator<AiStreamChunk>

class StubProvider implements AiProvider {
  readonly requests: AiGenerateRequest[] = []

  constructor(
    readonly name: string,
    private readonly respond: ResponseHandler,
    private readonly stream?: StreamHandler,
  ) {}

  generateResponse(request: AiGenerateRequest): Promise<AiProviderResult> {
    this.requests.push(request)
    return this.respond(request)
  }

  async *generateStream(request: AiGenerateRequest): AsyncGenerator<AiStreamChunk> {
    this.requests.push(request)
    if (this.stream) {
      yield* this.stream(request)
      return
    }
    const result = await this.respond(request)
    yield { text: result.text, done: false }
    yield { text: '', done: true }
  }
}

const request: AiGenerateRequest = {
  model: 'openai/gpt-4o-mini',
  messages: [{ role: 'user', content: 'Hello' }],
}

function failedProvider(name: string) {
  return new StubProvider(name, async () => {
    throw new AiProviderError('unavailable', `${name} unavailable`)
  })
}

describe('AI provider fallback gateway', () => {
  it('tries Gemini after the primary fails and sends Gemini its own model name', async () => {
    const primary = failedProvider('openrouter')
    const gemini = new StubProvider('gemini', async () => ({ text: 'Gemini answer', model: 'gemini-3.1-flash-lite', latencyMs: 10 }))
    const openai = failedProvider('openai')
    const gateway = new AiGateway({
      providerName: 'openrouter',
      env: { AI_PROVIDER: 'openrouter', GEMINI_MODEL: 'gemini-test-model', OPENAI_FALLBACK_MODEL: 'gpt-test-model' },
      providers: [primary, gemini, openai],
    })

    const result = await gateway.generateResponse(request)

    expect(primary.requests[0].model).toBe('openai/gpt-4o-mini')
    expect(gemini.requests[0].model).toBe('gemini-test-model')
    expect(openai.requests).toHaveLength(0)
    expect(result).toMatchObject({ text: 'Gemini answer', provider: 'gemini' })
  })

  it('continues to OpenAI when both the primary and Gemini fail', async () => {
    const primary = failedProvider('openrouter')
    const gemini = failedProvider('gemini')
    const openai = new StubProvider('openai', async () => ({ text: 'OpenAI answer', model: 'gpt-4o-mini', latencyMs: 10 }))
    const gateway = new AiGateway({ providerName: 'openrouter', env: {}, providers: [primary, gemini, openai] })

    const result = await gateway.generateResponse(request)

    expect(result.provider).toBe('openai')
    expect(openai.requests[0].model).toBe('gpt-4o-mini')
  })

  it('fails over when a provider returns no text or tool calls', async () => {
    const primary = new StubProvider('openrouter', async () => ({ text: '  ', model: 'openai/gpt-4o-mini', latencyMs: 1 }))
    const gemini = new StubProvider('gemini', async () => ({ text: 'Backup answer', model: 'gemini-3.1-flash-lite', latencyMs: 10 }))
    const gateway = new AiGateway({ providerName: 'openrouter', env: {}, providers: [primary, gemini] })

    await expect(gateway.generateResponse(request)).resolves.toMatchObject({ provider: 'gemini', text: 'Backup answer' })
  })

  it('fails over a stream only before any response content has been emitted', async () => {
    const primary = new StubProvider('openrouter', async () => ({ text: '', model: 'x', latencyMs: 1 }), async function* (): AsyncGenerator<AiStreamChunk> {
      yield* [] as AiStreamChunk[]
      throw new AiProviderError('unavailable', 'primary unavailable')
    })
    const gemini = new StubProvider('gemini', async () => ({ text: '', model: 'x', latencyMs: 1 }), async function* () {
      yield { text: 'Backup stream', done: false }
      yield { text: '', done: true }
    })
    const gateway = new AiGateway({ providerName: 'openrouter', env: {}, providers: [primary, gemini] })
    const chunks: AiStreamChunk[] = []
    for await (const chunk of gateway.generateStream(request)) chunks.push(chunk)

    expect(gemini.requests[0].model).toBe('gemini-3.1-flash-lite')
    expect(chunks[0].text).toBe('Backup stream')
  })

  it('does not restart a stream after partial content, which would duplicate the reply', async () => {
    const primary = new StubProvider('openrouter', async () => ({ text: '', model: 'x', latencyMs: 1 }), async function* () {
      yield { text: 'Partial', done: false }
      throw new AiProviderError('unavailable', 'stream disconnected')
    })
    const gemini = failedProvider('gemini')
    const gateway = new AiGateway({ providerName: 'openrouter', env: {}, providers: [primary, gemini] })

    await expect(async () => {
      for await (const _chunk of gateway.generateStream(request)) { /* consume */ }
    }).rejects.toThrow('stream disconnected')
    expect(gemini.requests).toHaveLength(0)
  })
})
