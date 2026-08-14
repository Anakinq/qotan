import { describe, expect, it } from 'vitest'

import { duplicateCustomerFilter, normalizeCustomerIdentity, normalizeEmail, normalizePhone } from '@/lib/business/customers'

describe('customer identity normalization', () => {
  it('lowercases and trims email addresses', () => {
    expect(normalizeEmail('  Ada@Qotan.app ')).toBe('ada@qotan.app')
  })

  it('strips spaces, dashes, brackets, dots, and leading + from phone numbers', () => {
    expect(normalizePhone('+234 801-234(5678)')).toBe('2348012345678')
    expect(normalizePhone('0801 234 5678')).toBe('08012345678')
  })

  it('normalizes a full customer identity', () => {
    const identity = normalizeCustomerIdentity({
      name: '  Ada Obi ',
      phone: '+234 801 234 5678',
      email: 'ADA@QOTAN.APP',
    })

    expect(identity.name).toBe('Ada Obi')
    expect(identity.phone).toBe('2348012345678')
    expect(identity.email).toBe('ada@qotan.app')
  })

  it('drops empty phone and email fields', () => {
    const identity = normalizeCustomerIdentity({ name: 'Ada Obi', phone: '', email: '' })

    expect(identity.phone).toBeUndefined()
    expect(identity.email).toBeUndefined()
  })
})

describe('duplicate customer matching', () => {
  it('returns null when there is nothing to match on', () => {
    const filter = duplicateCustomerFilter('business-1', { name: 'Ada Obi' })

    expect(filter).toBeNull()
  })

  it('matches on phone when only a phone is present', () => {
    const filter = duplicateCustomerFilter('business-1', { name: 'Ada', phone: '+234 801 234 5678' })

    expect(filter).toEqual({ phone: '2348012345678' })
  })

  it('matches on email when only an email is present', () => {
    const filter = duplicateCustomerFilter('business-1', { name: 'Ada', email: 'ADA@qotan.app' })

    expect(filter).toEqual({ email: 'ada@qotan.app' })
  })

  it('reports both phone and email so the caller can tell which matched', () => {
    const filter = duplicateCustomerFilter('business-1', {
      name: 'Ada',
      phone: '+234 801 234 5678',
      email: 'ada@qotan.app',
    })

    expect(filter).toEqual({ id: undefined, phone: '2348012345678', email: 'ada@qotan.app' })
  })

  it('normalizes the query values before returning them', () => {
    const filter = duplicateCustomerFilter('business-1', { name: 'Ada', phone: '234 801 234 5678' })

    expect(filter).toEqual({ phone: '2348012345678' })
  })
})
