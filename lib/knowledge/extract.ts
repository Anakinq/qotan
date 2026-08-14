/**
 * Knowledge document extraction foundation.
 *
 * Phase 3 deliberately keeps this modular and dependency-free:
 *
 *   UPLOAD -> STORE -> EXTRACT TEXT -> NORMALIZE -> CHUNK -> INDEX
 *
 * `extractText` understands plain text families plus a dependency-free PDF
 * reader (FlateDecode streams are inflated with node:zlib and text-drawing
 * operators are parsed out). Unsupported types are reported honestly so a
 * document is never presented as searchable before extraction has actually
 * succeeded.
 *
 * `chunkText` splits normalized text into overlapping, searchable chunks that
 * retain their source character range for provenance.
 */

import { inflateSync } from 'node:zlib'

export const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB
export const DEFAULT_CHUNK_LENGTH = 1000
export const DEFAULT_CHUNK_OVERLAP = 120

export interface ExtractResult {
  ok: boolean
  text: string
  error?: string
}

export interface Chunk {
  content: string
  charStart: number
  charEnd: number
}

const TEXT_MIME_TYPES = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/html',
  'text/xml',
  'application/json',
  'application/csv',
])

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/html',
  'text/xml',
  'application/json',
  'application/csv',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])

/**
 * MIME families are keyed by file extension so the server can reject obvious
 * type spoofing (e.g. a "txt" that claims to be a PDF).
 */
export const MIME_BY_EXTENSION: Record<string, string> = {
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  markdown: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  xml: 'text/xml',
  json: 'application/json',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

export function sanitizeFileName(fileName: string): string {
  let name = fileName.replace(/^.*[\\/]/, '') // strip any path component
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim()
  name = name.replace(/^\.+/, '').replace(/\.+$/, '')
  if (name.length > 150) {
    const extMatch = name.match(/(\.[a-zA-Z0-9]{1,10})$/)
    const stem = extMatch ? name.slice(0, 150 - extMatch[1].length) : name.slice(0, 150)
    name = extMatch ? `${stem}${extMatch[1]}` : stem
  }
  return name || 'document'
}

export function extensionFromName(fileName: string): string {
  const match = sanitizeFileName(fileName).toLowerCase().match(/\.([a-z0-9]{1,10})$/)
  return match?.[1] ?? ''
}

export function detectMimeType(fileName: string, declaredType: string | null): string | null {
  const ext = extensionFromName(fileName)
  const byExtension = ext ? MIME_BY_EXTENSION[ext] : undefined
  const normalized = (declaredType ?? '').toLowerCase().split(';')[0].trim()

  if (!byExtension) {
    // Unknown extension: only accept the declared type if it is allowed.
    return ALLOWED_DOCUMENT_MIME_TYPES.has(normalized) ? normalized : null
  }
  if (normalized && normalized !== 'application/octet-stream' && normalized !== byExtension) {
    // The declared type does not match the extension — treat as spoofing.
    return null
  }
  return byExtension
}

export function extractText(buffer: ArrayBuffer | Uint8Array, mimeType: string): ExtractResult {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const normalized = mimeType.toLowerCase()

  if (TEXT_MIME_TYPES.has(normalized)) {
    return { ok: true, text: decodeUtf8(bytes) }
  }

  if (normalized === 'application/pdf') {
    return extractPdfText(bytes)
  }

  return {
    ok: false,
    text: '',
    error: 'Document type is not supported for text extraction yet',
  }
}

function decodeUtf8(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('utf8')
}

// ---------------------------------------------------------------------------
// PDF text extraction (dependency-free foundation; handles FlateDecode streams)
// ---------------------------------------------------------------------------

function extractPdfText(bytes: Uint8Array): ExtractResult {
  const source = decodeLatin1(bytes)
  const texts: string[] = []

  // Find every stream body and inflate it when its dictionary uses FlateDecode.
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  let match: RegExpExecArray | null
  while ((match = streamRegex.exec(source)) !== null) {
    const raw = match[1]
    const streamStart = match.index
    const dictStart = source.lastIndexOf('<<', streamStart)

    let content: string
    if (dictStart >= 0 && source.slice(dictStart, streamStart).includes('FlateDecode')) {
      try {
        content = decodeLatin1(inflateSync(Buffer.from(raw, 'latin1')))
      } catch {
        continue // skip undecodable streams; other streams may still yield text
      }
    } else {
      content = raw
    }

    if (content.includes('Tj') || content.includes('TJ')) {
      texts.push(parsePdfTextOperators(content))
    }
  }

  const joined = texts
    .map((block) => block.replace(/\s+/g, ' ').trim())
    .filter((block) => block.length > 0)
    .join('\n')
    .trim()

  if (!joined) {
    return { ok: false, text: '', error: 'No readable text found in PDF' }
  }
  return { ok: true, text: joined }
}

function parsePdfTextOperators(content: string): string {
  const parts: string[] = []

  // Array form: [ (Hello) 12 (World) ] TJ
  const arrayRegex = /\[([\s\S]*?)\]\s*TJ/g
  let arrayMatch: RegExpExecArray | null
  while ((arrayMatch = arrayRegex.exec(content)) !== null) {
    parts.push(extractStrings(arrayMatch[1]))
  }

  // Simple form: (Hello World) Tj
  const stringRegex = /\(((?:[^()\\]|\\.)*)\)\s*Tj/g
  let stringMatch: RegExpExecArray | null
  while ((stringMatch = stringRegex.exec(content)) !== null) {
    parts.push(unescapePdfString(stringMatch[1]))
  }

  return parts.join(' ')
}

function extractStrings(chunk: string): string {
  const result: string[] = []
  const tokenRegex = /\(((?:[^()\\]|\\.)*)\)|(-?\d+(?:\.\d+)?)/g
  let match: RegExpExecArray | null
  while ((match = tokenRegex.exec(chunk)) !== null) {
    if (match[1] !== undefined) result.push(unescapePdfString(match[1]))
    else if (Number(match[2]) < -100) result.push(' ') // large negative = word gap
  }
  return result.join('')
}

function unescapePdfString(value: string): string {
  return value.replace(/\\([nrtbf()\\])/g, (_all, char: string) => {
    switch (char) {
      case 'n': return '\n'
      case 'r': return '\r'
      case 't': return '\t'
      case 'b': return '\b'
      case 'f': return '\f'
      default: return char
    }
  })
}

function decodeLatin1(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1')
}

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

export function normalizeExtractedText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function chunkText(text: string, maxLength = DEFAULT_CHUNK_LENGTH, overlap = DEFAULT_CHUNK_OVERLAP): Chunk[] {
  const normalized = normalizeExtractedText(text)
  if (!normalized) return []
  if (normalized.length <= maxLength) {
    return [{ content: normalized, charStart: 0, charEnd: normalized.length }]
  }

  const chunks: Chunk[] = []
  let start = 0

  while (start < normalized.length) {
    let end = Math.min(start + maxLength, normalized.length)
    if (end < normalized.length) {
      const boundary = normalized.lastIndexOf(' ', end)
      if (boundary > start + maxLength * 0.6) end = boundary
    }
    chunks.push({ content: normalized.slice(start, end).trim(), charStart: start, charEnd: end })
    if (end >= normalized.length) break
    start = Math.max(end - overlap, start + 1)
  }

  return chunks
}
