import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const MONEY_FORMATTERS = new Map<string, Intl.NumberFormat>()

export function formatMoney(amount: number, currency = 'NGN') {
  const key = currency || 'NGN'
  if (!MONEY_FORMATTERS.has(key)) {
    MONEY_FORMATTERS.set(key, new Intl.NumberFormat('en-NG', { style: 'currency', currency: key }))
  }
  return MONEY_FORMATTERS.get(key)!.format(amount)
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
