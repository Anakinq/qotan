import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

import { log, logger, getCorrelationId, generateCorrelationId, correlationStore } from '@/lib/logger'

describe('logger', () => {
  let consoleSpy: { log: ReturnType<typeof vi.spyOn>; info: ReturnType<typeof vi.spyOn>; warn: ReturnType<typeof vi.spyOn>; error: ReturnType<typeof vi.spyOn> }

  beforeEach(() => {
    consoleSpy = {
      log: vi.spyOn(console, 'log').mockImplementation(() => {}),
      info: vi.spyOn(console, 'info').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('LOG_LEVEL filtering', () => {
    it('debug level logs everything', () => {
      process.env.LOG_LEVEL = 'debug'
      log('debug', 'test debug')
      log('info', 'test info')
      log('warn', 'test warn')
      log('error', 'test error')

      expect(consoleSpy.log).toHaveBeenCalledOnce()
      expect(consoleSpy.info).toHaveBeenCalledOnce()
      expect(consoleSpy.warn).toHaveBeenCalledOnce()
      expect(consoleSpy.error).toHaveBeenCalledOnce()
    })

    it('info level suppresses debug', () => {
      process.env.LOG_LEVEL = 'info'
      log('debug', 'test debug')
      log('info', 'test info')
      log('warn', 'test warn')
      log('error', 'test error')

      expect(consoleSpy.log).not.toHaveBeenCalled()
      expect(consoleSpy.info).toHaveBeenCalledOnce()
      expect(consoleSpy.warn).toHaveBeenCalledOnce()
      expect(consoleSpy.error).toHaveBeenCalledOnce()
    })

    it('warn level suppresses debug and info', () => {
      process.env.LOG_LEVEL = 'warn'
      log('debug', 'test debug')
      log('info', 'test info')
      log('warn', 'test warn')
      log('error', 'test error')

      expect(consoleSpy.log).not.toHaveBeenCalled()
      expect(consoleSpy.info).not.toHaveBeenCalled()
      expect(consoleSpy.warn).toHaveBeenCalledOnce()
      expect(consoleSpy.error).toHaveBeenCalledOnce()
    })

    it('error level only logs errors', () => {
      process.env.LOG_LEVEL = 'error'
      log('debug', 'test debug')
      log('info', 'test info')
      log('warn', 'test warn')
      log('error', 'test error')

      expect(consoleSpy.log).not.toHaveBeenCalled()
      expect(consoleSpy.info).not.toHaveBeenCalled()
      expect(consoleSpy.warn).not.toHaveBeenCalled()
      expect(consoleSpy.error).toHaveBeenCalledOnce()
    })

    it('defaults to info in production', () => {
      const originalEnv = process.env.NODE_ENV
      const originalLevel = process.env.LOG_LEVEL
      // Direct assignment works for process.env in test environments
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
      delete process.env.LOG_LEVEL

      log('debug', 'test debug')
      log('info', 'test info')

      expect(consoleSpy.log).not.toHaveBeenCalled()
      expect(consoleSpy.info).toHaveBeenCalledOnce()

      ;(process.env as Record<string, string | undefined>).NODE_ENV = originalEnv
      if (originalLevel !== undefined) process.env.LOG_LEVEL = originalLevel
    })
  })

  describe('logger convenience methods', () => {
    it('logger.info calls log with info level', () => {
      process.env.LOG_LEVEL = 'debug'
      logger.info('hello', { key: 'value' })
      expect(consoleSpy.info).toHaveBeenCalledOnce()
    })

    it('logger.warn calls log with warn level', () => {
      process.env.LOG_LEVEL = 'debug'
      logger.warn('hello')
      expect(consoleSpy.warn).toHaveBeenCalledOnce()
    })

    it('logger.error calls log with error level', () => {
      process.env.LOG_LEVEL = 'debug'
      logger.error('hello')
      expect(consoleSpy.error).toHaveBeenCalledOnce()
    })

    it('logger.debug calls log with debug level', () => {
      process.env.LOG_LEVEL = 'debug'
      logger.debug('hello')
      expect(consoleSpy.log).toHaveBeenCalledOnce()
    })
  })

  describe('correlation ID', () => {
    it('generateCorrelationId returns a UUID', () => {
      const id = generateCorrelationId()
      expect(id).toMatch(/^[0-9a-f-]{36}$/)
    })

    it('getCorrelationId returns undefined outside async context', () => {
      expect(getCorrelationId()).toBeUndefined()
    })

    it('getCorrelationId returns the ID inside correlationStore.run', async () => {
      const id = generateCorrelationId()
      await correlationStore.run({ correlationId: id }, async () => {
        expect(getCorrelationId()).toBe(id)
      })
    })

    it('correlation ID appears in log payload', async () => {
      const id = generateCorrelationId()
      process.env.LOG_LEVEL = 'debug'
      await correlationStore.run({ correlationId: id }, async () => {
        log('info', 'test message')
      })

      const call = consoleSpy.info.mock.calls[0][0]
      expect(call).toHaveProperty('correlationId', id)
    })
  })
})
