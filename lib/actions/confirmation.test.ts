import { describe, expect, it } from 'vitest'

import { isConfirmation, isDecline } from '@/lib/actions/confirmation'

describe('isConfirmation', () => {
  it.each(['yes', 'Yes', 'YES', 'sure', 'ok', 'okay', 'fine', 'go ahead', 'proceed', 'place it', 'place the order', 'confirm', 'do it', 'yes please', 'sounds good', 'correct', 'alright'])(
    'accepts "%s"',
    (text) => {
      expect(isConfirmation(text)).toBe(true)
    },
  )

  it.each(['yes, go ahead', 'sure, place it', 'ok, proceed', 'Yes!'])('accepts prefix confirmations like "%s"', (text) => {
    expect(isConfirmation(text)).toBe(true)
  })

  it.each(['please', 'maybe', 'not sure', 'yes but can you make it small', 'sure thing buddy', 'hello', 'yes we are open', 'ok great'])(
    'rejects "%s"',
    (text) => {
      expect(isConfirmation(text)).toBe(false)
    },
  )
})

describe('isDecline', () => {
  it.each(['no', 'No', 'nope', 'no thanks', 'never mind', 'cancel', 'cancel it', "don't", 'not now', 'skip it'])('accepts "%s"', (text) => {
    expect(isDecline(text)).toBe(true)
  })

  it.each(['no, thanks, cancel it', 'no thanks never mind'])('accepts contextual declines like "%s"', (text) => {
    expect(isDecline(text)).toBe(true)
  })

  it.each(['yes', 'please', 'maybe', 'actually go ahead', 'no, please do it', 'cancel the order number is QTN-20260701-00001'])(
    'rejects "%s"',
    (text) => {
      expect(isDecline(text)).toBe(false)
    },
  )
})
