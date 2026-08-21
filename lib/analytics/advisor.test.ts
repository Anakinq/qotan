import { describe, expect, it, vi, beforeEach } from 'vitest'

import type { AnalyticsSnapshot } from './types'

vi.mock('@/lib/ai/gateway', () => ({
  createGateway: vi.fn(),
}))

vi.mock('@/lib/ai/config', () => ({
  getAiModelConfig: vi.fn(() => ({
    model: 'gpt-4o-mini',
    temperature: 0.4,
    maxTokens: 512,
    timeoutMs: 30000,
  })),
  getProviderName: vi.fn(() => 'openai'),
}))

import { createGateway } from '@/lib/ai/gateway'
import { advisorTurn } from './advisor'

function managerSnapshot(overrides: Partial<AnalyticsSnapshot> = {}): AnalyticsSnapshot {
  return {
    revenue: {
      totalRevenue: 10000,
      totalOrders: 5,
      averageOrderValue: 2000,
      revenueByPeriod: [{ period: '2026-07-01', revenue: 10000, orders: 5 }],
      revenueByProduct: [{ productId: 'p-1', productName: 'Jollof', revenue: 10000, quantity: 5 }],
      currency: 'NGN',
    },
    profit: {
      totalCost: 5000,
      totalRevenue: 10000,
      grossProfit: 5000,
      grossMarginPercent: 50,
      profitByProduct: [],
    },
    sales: {
      orderVolumeByPeriod: [{ period: '2026-07-01', count: 5 }],
      topProducts: [{ productName: 'Jollof', quantity: 5, revenue: 10000 }],
      peakHours: [{ hour: 14, orders: 3 }],
      revenueGrowth: { current: 10000, previous: 8000, changePercent: 25 },
      orderGrowth: { current: 5, previous: 4, changePercent: 25 },
    },
    inventory: {
      totalStockValue: 0,
      lowStockCount: 1,
      outOfStockCount: 0,
      totalProducts: 3,
      stockByProduct: [{ productName: 'Jollof', quantity: 10, status: 'in_stock' }],
    },
    customer: {
      totalCustomers: 10,
      newCustomersByPeriod: [{ period: '2026-07-01', count: 5 }],
      topCustomersByLifetimeValue: [{ customerId: 'c-1', name: 'Alice', totalSpend: 5000, orderCount: 3, averageOrderValue: 1666.67 }],
      segmentBreakdown: [{ segment: 'vip', count: 2, revenue: 8000 }],
    },
    marketing: {
      totalCampaigns: 2,
      totalPublications: 5,
      channelBreakdown: [{ channel: 'telegram', published: 3, failed: 1, total: 4 }],
      campaignPerformance: [],
    },
    period: { from: '2026-07-01', to: '2026-07-31' },
    currency: 'NGN',
    isManager: true,
    ...overrides,
  }
}

describe('advisorTurn', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns a helpful message when AI provider is not configured', async () => {
    vi.mocked(createGateway).mockReturnValue({
      available: false,
      generateResponse: vi.fn(),
    } as never)
    const snapshot = managerSnapshot()
    const result = await advisorTurn(snapshot, [], 'What is my revenue?')
    expect(result.response).toContain('not configured')
    expect(result.citations).toHaveLength(0)
  })

  it('calls the AI provider with the snapshot context', async () => {
    const mockGenerate = vi.fn().mockResolvedValue({ text: 'Your revenue is 10,000 NGN.' })
    vi.mocked(createGateway).mockReturnValue({
      available: true,
      generateResponse: mockGenerate,
    } as never)

    const snapshot = managerSnapshot()
    await advisorTurn(snapshot, [], 'What is my revenue?')

    expect(mockGenerate).toHaveBeenCalledOnce()
    const callArgs = mockGenerate.mock.calls[0][0]
    const systemMessage = callArgs.messages[0]
    expect(systemMessage.role).toBe('system')
    expect(systemMessage.content).toContain('ANALYTICS SNAPSHOT')
    expect(systemMessage.content).toContain('10,000')
    expect(systemMessage.content).toContain('Profit & Margins')
  })

  it('includes profit data in system prompt for managers', async () => {
    const mockGenerate = vi.fn().mockResolvedValue({ text: 'Your margin is 50%.' })
    vi.mocked(createGateway).mockReturnValue({
      available: true,
      generateResponse: mockGenerate,
    } as never)

    const snapshot = managerSnapshot()
    await advisorTurn(snapshot, [], 'How are my margins?')

    const systemPrompt = mockGenerate.mock.calls[0][0].messages[0].content
    expect(systemPrompt).toContain('You have access to profit and margin data')
    expect(systemPrompt).toContain('50.0%')
  })

  it('excludes profit data from system prompt for non-managers', async () => {
    const mockGenerate = vi.fn().mockResolvedValue({ text: 'I cannot see margin data.' })
    vi.mocked(createGateway).mockReturnValue({
      available: true,
      generateResponse: mockGenerate,
    } as never)

    const snapshot = managerSnapshot({ isManager: false, profit: null })
    await advisorTurn(snapshot, [], 'What are my margins?')

    const systemPrompt = mockGenerate.mock.calls[0][0].messages[0].content
    expect(systemPrompt).toContain('You do NOT have access to profit/margin data')
    expect(systemPrompt).not.toContain('Profit & Margins')
  })

  it('includes conversation history in the request', async () => {
    const mockGenerate = vi.fn().mockResolvedValue({ text: 'Revenue is 10,000.' })
    vi.mocked(createGateway).mockReturnValue({
      available: true,
      generateResponse: mockGenerate,
    } as never)

    const history = [
      { role: 'user' as const, content: 'Hi' },
      { role: 'assistant' as const, content: 'Hello!' },
    ]
    await advisorTurn(managerSnapshot(), history, 'Revenue?')

    const messages = mockGenerate.mock.calls[0][0].messages
    expect(messages.length).toBe(4) // system + 2 history + user
    expect(messages[1].content).toBe('Hi')
    expect(messages[2].content).toBe('Hello!')
    expect(messages[3].content).toBe('Revenue?')
  })

  it('limits history to 20 messages', async () => {
    const mockGenerate = vi.fn().mockResolvedValue({ text: 'Ok' })
    vi.mocked(createGateway).mockReturnValue({
      available: true,
      generateResponse: mockGenerate,
    } as never)

    const history = Array.from({ length: 30 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `Message ${i}`,
    }))
    await advisorTurn(managerSnapshot(), history, 'Last question')

    const messages = mockGenerate.mock.calls[0][0].messages
    expect(messages.length).toBe(22) // system + 20 history + user
  })

  it('citations are detected from the response text', async () => {
    const mockGenerate = vi.fn().mockResolvedValue({
      text: 'Your revenue is strong and inventory looks good. Customer segments are growing.',
    })
    vi.mocked(createGateway).mockReturnValue({
      available: true,
      generateResponse: mockGenerate,
    } as never)

    const result = await advisorTurn(managerSnapshot(), [], 'Tell me about my business')
    expect(result.citations).toContain('Revenue data')
    expect(result.citations).toContain('Inventory data')
    expect(result.citations).toContain('Customer data')
  })

  it('uses a low temperature for deterministic responses', async () => {
    const mockGenerate = vi.fn().mockResolvedValue({ text: 'Ok' })
    vi.mocked(createGateway).mockReturnValue({
      available: true,
      generateResponse: mockGenerate,
    } as never)

    await advisorTurn(managerSnapshot(), [], 'test')
    const callArgs = mockGenerate.mock.calls[0][0]
    expect(callArgs.temperature).toBe(0.3)
    expect(callArgs.maxTokens).toBe(1024)
  })
})