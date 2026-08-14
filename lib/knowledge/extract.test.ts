import { describe, expect, it } from 'vitest'

import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  chunkText,
  detectMimeType,
  extensionFromName,
  extractText,
  normalizeExtractedText,
  sanitizeFileName,
} from '@/lib/knowledge/extract'

function toUint8Array(text: string) {
  return new TextEncoder().encode(text)
}

describe('sanitizeFileName', () => {
  it('strips path components', () => {
    expect(sanitizeFileName('C:\\docs\\manual.pdf')).toBe('manual.pdf')
    expect(sanitizeFileName('/tmp/uploads/pricelist.csv')).toBe('pricelist.csv')
  })

  it('replaces illegal characters', () => {
    expect(sanitizeFileName('a:b<c>d"e|h?i*.txt')).toBe('a-b-c-d-e-h-i-.txt')
  })

  it('collapses whitespace and trims surrounding dots', () => {
    expect(sanitizeFileName('  my  notes  .txt  ')).toBe('my notes .txt')
    expect(sanitizeFileName('..hidden..txt')).toBe('hidden..txt')
  })

  it('caps very long names while preserving the extension', () => {
    const longName = 'x'.repeat(300) + '.pdf'
    const result = sanitizeFileName(longName)
    expect(result.length).toBeLessThanOrEqual(150)
    expect(result.endsWith('.pdf')).toBe(true)
  })

  it('falls back to a safe default when empty', () => {
    expect(sanitizeFileName('...')).toBe('document')
  })
})

describe('extensionFromName', () => {
  it('extracts the lowercase extension', () => {
    expect(extensionFromName('PRICE_LIST.PDF')).toBe('pdf')
    expect(extensionFromName('readme.md')).toBe('md')
  })

  it('returns empty when there is no extension', () => {
    expect(extensionFromName('readme')).toBe('')
  })
})

describe('detectMimeType', () => {
  it('trusts the extension when the declared type matches', () => {
    expect(detectMimeType('manual.pdf', 'application/pdf')).toBe('application/pdf')
    expect(detectMimeType('notes.txt', 'text/plain')).toBe('text/plain')
  })

  it('rejects declared types that contradict the extension (spoofing)', () => {
    expect(detectMimeType('notes.txt', 'application/pdf')).toBeNull()
    expect(detectMimeType('evil.pdf', 'text/plain')).toBeNull()
  })

  it('allows octet-stream to match a known extension', () => {
    expect(detectMimeType('manual.pdf', 'application/octet-stream')).toBe('application/pdf')
  })

  it('accepts an unknown extension when the declared type is allowed', () => {
    expect(detectMimeType('notes.unknown', 'text/markdown')).toBe('text/markdown')
  })

  it('rejects unknown extensions with unsupported declared types', () => {
    expect(detectMimeType('notes.unknown', 'application/x-msdownload')).toBeNull()
  })

  it('only allows the documented MIME types', () => {
    expect(ALLOWED_DOCUMENT_MIME_TYPES.has('application/pdf')).toBe(true)
    expect(ALLOWED_DOCUMENT_MIME_TYPES.has('text/plain')).toBe(true)
    expect(ALLOWED_DOCUMENT_MIME_TYPES.has('image/png')).toBe(false)
  })
})

describe('extractText', () => {
  it('decodes plain text', () => {
    const result = extractText(toUint8Array('Hello, Qotan!'), 'text/plain')
    expect(result.ok).toBe(true)
    expect(result.text).toBe('Hello, Qotan!')
  })

  it('extracts text from a simple uncompressed PDF', () => {
    const pdf = [
      '%PDF-1.4',
      '1 0 obj',
      '<< /Length 100 >>',
      'stream',
      'BT /F1 12 Tf 72 720 Td (Hello World) Tj ET',
      'endstream',
      'endobj',
      '%%EOF',
    ].join('\n')

    const result = extractText(toUint8Array(pdf), 'application/pdf')
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Hello World')
  })

  it('extracts text from a PDF string-array TJ operator', () => {
    const pdf = [
      '%PDF-1.4',
      '1 0 obj',
      '<< /Length 100 >>',
      'stream',
      'BT /F1 12 Tf 72 720 Td [(Refund) 20 (Policy)] TJ ET',
      'endstream',
      'endobj',
      '%%EOF',
    ].join('\n')

    const result = extractText(toUint8Array(pdf), 'application/pdf')
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Refund')
    expect(result.text).toContain('Policy')
  })

  it('reports an error for PDFs with no readable text', () => {
    const pdf = ['%PDF-1.4', '1 0 obj', '<< /Length 0 >>', 'stream', 'endstream', 'endobj', '%%EOF'].join('\n')

    const result = extractText(toUint8Array(pdf), 'application/pdf')
    expect(result.ok).toBe(false)
    expect(result.error).toBeTruthy()
  })

  it('reports unsupported types honestly', () => {
    const result = extractText(toUint8Array('data'), 'application/zip')
    expect(result.ok).toBe(false)
    expect(result.text).toBe('')
  })
})

describe('normalizeExtractedText', () => {
  it('normalizes line endings and whitespace', () => {
    expect(normalizeExtractedText('  a \r\n b\r c \n\n\n  d  ')).toBe('a \n b\n c \n\n d')
  })
})

describe('chunkText', () => {
  it('returns a single chunk for short text', () => {
    const chunks = chunkText('Short text.', 1000, 120)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].content).toBe('Short text.')
    expect(chunks[0].charStart).toBe(0)
  })

  it('returns empty for empty input', () => {
    expect(chunkText('  ')).toHaveLength(0)
  })

  it('splits long text into overlapping chunks', () => {
    const words = Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ')
    const chunks = chunkText(words, 100, 20)

    expect(chunks.length).toBeGreaterThan(1)
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i].charStart).toBeLessThan(chunks[i - 1].charEnd)
    }
  })

  it('never produces chunks longer than maxLength', () => {
    const words = Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ')
    const chunks = chunkText(words, 200, 30)

    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(200)
    }
  })

  it('prefers word boundaries when splitting', () => {
    const text = Array.from({ length: 80 }, (_, i) => `longword${i}`).join(' ')
    const chunks = chunkText(text, 50, 5)

    for (const chunk of chunks) {
      expect(chunk.content.startsWith(' ')).toBe(false)
      expect(chunk.content.endsWith(' ')).toBe(false)
    }
  })
})
