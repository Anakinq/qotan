import { describe, expect, it } from 'vitest'

import { mapChannelConnectionRow } from '@/lib/channels/connection'
import { ChannelIdentityError } from '@/lib/channels/errors'
import {
  linkChannelIdentityToCustomer,
  matchExistingCustomer,
  resolveChannelIdentity,
  unlinkChannelIdentityCustomer,
} from '@/lib/channels/identity'
import {
  createFakeChannelClient,
  seedConnection,
  seedCustomer,
  seedIdentity,
} from '@/tests/helpers/fake-supabase-channels'

const BUSINESS = 'bus-1'

function seededClient() {
  const { client } = createFakeChannelClient()
  const connectionRow = seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' })
  const connection = mapChannelConnectionRow(connectionRow)
  return { client, connection, connectionRow }
}

describe('matchExistingCustomer', () => {
  it('matches whatsapp senders by normalized phone, never fuzzy', async () => {
    const { client } = createFakeChannelClient()
    seedCustomer(client.store, { business_id: BUSINESS, phone: '2348012345678' })

    expect(await matchExistingCustomer(client, BUSINESS, 'whatsapp', '+234 801 234 5678')).toBeTruthy()
    // Different digits must NOT match.
    expect(await matchExistingCustomer(client, BUSINESS, 'whatsapp', '+2348012345679')).toBeNull()
  })

  it('matches email senders case-insensitively', async () => {
    const { client } = createFakeChannelClient()
    seedCustomer(client.store, { business_id: BUSINESS, email: 'ada@lovelace.dev' })

    expect(await matchExistingCustomer(client, BUSINESS, 'email', '  ADA@Lovelace.Dev ')).toBeTruthy()
  })

  it('never matches for channels with no deterministic key', async () => {
    const { client } = createFakeChannelClient()
    seedCustomer(client.store, { business_id: BUSINESS, phone: '2348012345678' })

    expect(await matchExistingCustomer(client, BUSINESS, 'telegram', '+2348012345678')).toBeNull()
  })

  it('is isolated per business', async () => {
    const { client } = createFakeChannelClient()
    seedCustomer(client.store, { business_id: 'other-bus', phone: '2348012345678' })

    expect(await matchExistingCustomer(client, BUSINESS, 'whatsapp', '+2348012345678')).toBeNull()
  })
})

describe('resolveChannelIdentity', () => {
  it('creates an UNRESOLVED identity and never auto-creates a customer', async () => {
    const { client, connection } = seededClient()

    const result = await resolveChannelIdentity(client, connection, '15551234567', { displayName: 'Ada' })

    expect(result.created).toBe(true)
    expect(result.status).toBe('unresolved')
    expect(result.customerId).toBeNull()
    expect(result.channelIdentityId).toBeTruthy()
    expect(client.store.customers).toHaveLength(0)

    const identity = client.store.channelIdentities[0]
    expect(identity).toBeDefined()
    expect(identity.customer_id).toBeNull()
    expect(identity.display_name).toBe('Ada')
  })

  it('links to an existing customer with a matching phone (RESOLVED)', async () => {
    const { client, connection } = seededClient()
    const customer = seedCustomer(client.store, { business_id: BUSINESS, name: 'Ada Lovelace', phone: '2348012345678' })

    const result = await resolveChannelIdentity(client, connection, '+2348012345678')

    expect(result.status).toBe('resolved')
    expect(result.customerId).toBe(customer.id)
    expect(client.store.customers).toHaveLength(1)
    expect(client.store.channelIdentities[0].customer_id).toBe(customer.id)
  })

  it('returns the same identity on repeat resolutions', async () => {
    const { client, connection } = seededClient()

    const first = await resolveChannelIdentity(client, connection, '15551234567')
    const second = await resolveChannelIdentity(client, connection, '15551234567')

    expect(first.channelIdentityId).toBe(second.channelIdentityId)
    expect(second.created).toBe(false)
    expect(client.store.channelIdentities).toHaveLength(1)
  })

  it('touches last_seen_at and display_name on repeat resolutions', async () => {
    const { client, connection } = seededClient()
    await resolveChannelIdentity(client, connection, '15551234567', { displayName: 'First' })
    const result = await resolveChannelIdentity(client, connection, '15551234567', { displayName: 'Updated Name' })

    expect(result.created).toBe(false)
    expect(client.store.channelIdentities[0].display_name).toBe('Updated Name')
  })

  it('keeps identities isolated per connection', async () => {
    const { client } = createFakeChannelClient()
    const connA = mapChannelConnectionRow(seedConnection(client.store, { business_id: BUSINESS, channel: 'telegram' }))
    const connB = mapChannelConnectionRow(seedConnection(client.store, { business_id: BUSINESS, channel: 'whatsapp' }))

    const a = await resolveChannelIdentity(client, connA, 'user-42')
    const b = await resolveChannelIdentity(client, connB, 'user-42')

    expect(a.channelIdentityId).not.toBe(b.channelIdentityId)
    expect(client.store.channelIdentities).toHaveLength(2)
  })

  it('throws a typed error when the identity lookup fails', async () => {
    const { client, connection } = seededClient()
    client.store.queryErrors = { channel_identities: 'connection refused' }

    await expect(resolveChannelIdentity(client, connection, '15551234567')).rejects.toThrow(ChannelIdentityError)
  })
})

describe('linkChannelIdentityToCustomer', () => {
  it('links an identity to a customer of the same business', async () => {
    const { client, connection } = seededClient()
    const identity = seedIdentity(client.store, {
      business_id: BUSINESS,
      channel_connection_id: connection.id,
      channel: 'whatsapp',
      external_user_id: '15551234567',
    })
    const customer = seedCustomer(client.store, { business_id: BUSINESS, name: 'Ada' })

    const result = await linkChannelIdentityToCustomer(client, BUSINESS, identity.id, customer.id)

    expect(result.status).toBe('resolved')
    expect(result.customerId).toBe(customer.id)
    expect(client.store.channelIdentities[0].customer_id).toBe(customer.id)
    expect(client.store.auditLogs.some((log) => log.action === 'channel.identity_linked')).toBe(true)
  })

  it('refuses to link a customer from another business', async () => {
    const { client, connection } = seededClient()
    const identity = seedIdentity(client.store, {
      business_id: BUSINESS,
      channel_connection_id: connection.id,
      channel: 'whatsapp',
      external_user_id: '15551234567',
    })
    const stranger = seedCustomer(client.store, { business_id: 'other-bus', name: 'Stranger' })

    await expect(linkChannelIdentityToCustomer(client, BUSINESS, identity.id, stranger.id)).rejects.toThrow(ChannelIdentityError)
    expect(client.store.channelIdentities[0].customer_id).toBeNull()
  })
})

describe('unlinkChannelIdentityCustomer', () => {
  it('clears the customer link and audits the event', async () => {
    const { client, connection } = seededClient()
    const customer = seedCustomer(client.store, { business_id: BUSINESS, name: 'Ada' })
    const identity = seedIdentity(client.store, {
      business_id: BUSINESS,
      channel_connection_id: connection.id,
      channel: 'whatsapp',
      external_user_id: '15551234567',
      customer_id: customer.id,
    })

    const result = await unlinkChannelIdentityCustomer(client, BUSINESS, identity.id)

    expect(result.status).toBe('unresolved')
    expect(result.customerId).toBeNull()
    expect(client.store.channelIdentities[0].customer_id).toBeNull()
    expect(client.store.auditLogs.some((log) => log.action === 'channel.identity_unlinked')).toBe(true)
  })
})
