import { describe, expect, it } from 'vitest'

import { channelConversationKey } from '@/lib/channels/constants'
import { resolveConversation } from '@/lib/channels/conversation'
import { createFakeChannelClient } from '@/tests/helpers/fake-supabase-channels'

const BUSINESS = 'bus-1'
const CHANNEL = 'whatsapp'

describe('resolveConversation', () => {
  it('creates one conversation keyed to the channel identity on first call', async () => {
    const { client } = createFakeChannelClient()
    const identityId = 'identity-1'

    const result = await resolveConversation(client, BUSINESS, CHANNEL, identityId, null)

    expect(result.created).toBe(true)
    expect(result.customerId).toBeNull()
    expect(result.conversationId).toBeTruthy()
    expect(client.store.conversations[0].external_id).toBe(channelConversationKey(identityId))
    expect(client.store.conversations[0].channel).toBe(CHANNEL)
  })

  it('returns the same conversation deterministically for the same identity', async () => {
    const { client } = createFakeChannelClient()
    const identityId = 'identity-1'

    const first = await resolveConversation(client, BUSINESS, CHANNEL, identityId, null)
    const second = await resolveConversation(client, BUSINESS, CHANNEL, identityId, null)

    expect(second.created).toBe(false)
    expect(second.conversationId).toBe(first.conversationId)
    expect(client.store.conversations).toHaveLength(1)
  })

  it('maps different identities to different conversations', async () => {
    const { client } = createFakeChannelClient()

    const a = await resolveConversation(client, BUSINESS, CHANNEL, 'identity-1', null)
    const b = await resolveConversation(client, BUSINESS, CHANNEL, 'identity-2', null)

    expect(a.conversationId).not.toBe(b.conversationId)
  })

  it('backfills the customer id when the identity is later linked', async () => {
    const { client } = createFakeChannelClient()
    const identityId = 'identity-1'

    await resolveConversation(client, BUSINESS, CHANNEL, identityId, null)
    const result = await resolveConversation(client, BUSINESS, CHANNEL, identityId, 'customer-9')

    expect(result.customerId).toBe('customer-9')
    expect(client.store.conversations[0].customer_id).toBe('customer-9')
  })

  it('creates conversations with the resolved customer when known up front', async () => {
    const { client } = createFakeChannelClient()

    const result = await resolveConversation(client, BUSINESS, CHANNEL, 'identity-1', 'customer-9')

    expect(result.customerId).toBe('customer-9')
    expect(client.store.conversations[0].customer_id).toBe('customer-9')
  })

  it('keeps conversations isolated per business', async () => {
    const { client } = createFakeChannelClient()
    const identityId = 'identity-1'

    await resolveConversation(client, 'bus-1', CHANNEL, identityId, null)
    await resolveConversation(client, 'bus-2', CHANNEL, identityId, null)

    expect(client.store.conversations).toHaveLength(2)
  })
})
