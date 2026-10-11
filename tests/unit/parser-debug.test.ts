import { describe, expect, it } from 'vitest'

import { deterministicParseForService } from '@/lib/teach/parser'

describe('parser debug — what area does deterministicParse return', () => {
  const inputs = [
    'We sell Jollof rice for 3500, we close at 10pm on weekdays',
    'Delivery fee is 1500, we deliver to Lekki',
    'We accept card and bank transfer, price of rice is 3000',
    'Rice stock is now 20 bags, our address is 15 Allen Ave',
    'Return policy is 7 days, we close at 9pm Fridays',
    'Jollof rice is now 3500 and we close at 10pm',
    'We accept card, price of rice is 3000',
    'Rice stock is now 20, our address is 15 Allen Ave',
    'Return policy is 7 days and we close Fridays at 9pm',
    'We sell beans for 2500, we accept POS',
    'Hours are 9-5 Mondays through Fridays',
    "We're open until 11pm Fridays, closed Sundays",
    'Add beef burger for 2000, we close at 10pm',
    'Change rice price to 4000, we deliver to Yaba',
    'Cake is now available for 2000 and we deliver to Lekki',
    'Our return policy is 30 days, we close at 9pm',
    'We no longer sell spaghetti, we close at 9pm',
    'Delivery is 500, we accept card and transfer',
    'Rice is now 3000, beans is now 2000',
    'Rice is now 3000, beans is now 2000, we close at 10pm',
    'We have 50 bags of rice, price is 3000',
    'Our new product is cake at 2000, delivery is 500',
    'We are open 8am-6pm, accept card only',
    'Jollof rice 3500, beans 2000, close 10pm, deliver Lekki, accept card',
  ]

  it('logs parser knowledge_area for each input', () => {
    for (const t of inputs) {
      const r = deterministicParseForService(t)
      // Log via vitest — some inputs may return ok=false (ambiguous/unrecognized)
      // @ts-expect-error console not type-safe but we need the output
      console.log(`${t.substring(0, 50)}... -> ok=${r?.ok}, area=${r?.ok ? r.instruction.knowledge_area : 'NONE'}`)
    }
  })
})