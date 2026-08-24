'use client'

import { createContext, useContext, useCallback, useMemo, useState, type ReactNode } from 'react'

import type { QotanUiContext, QotanUiSection } from '@/lib/qotan/ui-context'

interface UiContextValue {
  context: QotanUiContext
  setSection: (section: QotanUiSection) => void
  setEntity: (entityType: QotanUiContext['entityType'], entityId?: string) => void
  setView: (view: string | undefined) => void
  setAction: (action: string | undefined) => void
  update: (patch: Partial<QotanUiContext>) => void
}

const Ctx = createContext<UiContextValue | null>(null)

export function QotanUiContextProvider({ children, initialSection = 'home' }: { children: ReactNode; initialSection?: QotanUiSection }) {
  const [context, setContext] = useState<QotanUiContext>({ section: initialSection })

  const setSection = useCallback((section: QotanUiSection) => {
    setContext((c) => ({ ...c, section, entityType: undefined, entityId: undefined, view: undefined, action: undefined }))
  }, [])

  const setEntity = useCallback((entityType: QotanUiContext['entityType'], entityId?: string) => {
    setContext((c) => ({ ...c, entityType, entityId }))
  }, [])

  const setView = useCallback((view: string | undefined) => setContext((c) => ({ ...c, view })), [])
  const setAction = useCallback((action: string | undefined) => setContext((c) => ({ ...c, action })), [])
  const update = useCallback((patch: Partial<QotanUiContext>) => setContext((c) => ({ ...c, ...patch })), [])

  const value = useMemo(() => ({ context, setSection, setEntity, setView, setAction, update }), [context, setSection, setEntity, setView, setAction, update])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useQotanUiContext(): UiContextValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useQotanUiContext must be inside QotanUiContextProvider')
  return v
}

export function useQotanUiContextOptional(): UiContextValue | null {
  return useContext(Ctx)
}
