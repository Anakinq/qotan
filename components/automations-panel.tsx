'use client'

import { useCallback, useEffect, useState } from 'react'
import { Bot, Plus, Play, Pause, Trash2, CheckCircle, XCircle, Clock, Bell, ChevronRight, Eye, RotateCcw, Sparkles } from 'lucide-react'

import type { BusinessRole } from '@/lib/types/database'
import type {
  AutomationRule,
  AutomationRun,
  AutomationNotification,
  AutomationSuggestion,
  AutomationStatus,
  TriggerType,
  AutomationActionType,
} from '@/lib/automation/types'
import { AUTOMATION_STATUSES, TRIGGER_TYPES, AUTOMATION_ACTION_TYPES } from '@/lib/automation/constants'

interface Props {
  businessId: string
  role: BusinessRole
}

type Tab = 'rules' | 'runs' | 'notifications'

export function AutomationsPanel({ businessId, role }: Props) {
  const [tab, setTab] = useState<Tab>('rules')
  const [rules, setRules] = useState<AutomationRule[]>([])
  const [runs, setRuns] = useState<AutomationRun[]>([])
  const [notifications, setNotifications] = useState<AutomationNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedRule, setSelectedRule] = useState<AutomationRule | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showDetailModal, setShowDetailModal] = useState(false)
  const [suggestions, setSuggestions] = useState<AutomationSuggestion[]>([])
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const [createFromSuggestion, setCreateFromSuggestion] = useState<AutomationSuggestion | null>(null)

  const isManager = role === 'owner' || role === 'admin'

  // ---------------------------------------------------------------------------
  // Data fetching
  // ---------------------------------------------------------------------------

  const fetchRules = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/automations?businessId=${businessId}`)
      const data = await res.json()
      if (data.ok) {
        setRules(data.data)
      } else {
        setError(data.error ?? 'Failed to load automations')
      }
    } catch {
      setError('Failed to load automations')
    } finally {
      setLoading(false)
    }
  }, [businessId])

  const fetchRuns = useCallback(async (ruleId: string) => {
    try {
      const res = await fetch(`/api/automations/${ruleId}/runs?businessId=${businessId}`)
      const data = await res.json()
      if (data.ok) {
        setRuns(data.data)
      }
    } catch {
      // silent
    }
  }, [businessId])

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch(`/api/automations/notifications?businessId=${businessId}`)
      const data = await res.json()
      if (data.ok) {
        setNotifications(data.data)
        setUnreadCount(data.unreadCount ?? 0)
      }
    } catch {
      // silent
    }
  }, [businessId])

  const fetchSuggestions = useCallback(async () => {
    setLoadingSuggestions(true)
    try {
      const res = await fetch(`/api/automations/suggestions?businessId=${businessId}`, { method: 'POST' })
      const data = await res.json()
      if (data.ok) {
        setSuggestions(data.data)
      }
    } catch {
      // silent
    } finally {
      setLoadingSuggestions(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchRules()
    fetchNotifications()
  }, [fetchRules, fetchNotifications])

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  const transitionRule = useCallback(async (ruleId: string, transition: AutomationStatus, extra?: { rejectionReason?: string }) => {
    try {
      const res = await fetch(`/api/automations/${ruleId}?businessId=${businessId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transition, ...extra }),
      })
      const data = await res.json()
      if (data.ok) {
        fetchRules()
        if (selectedRule?.id === ruleId) {
          setSelectedRule(null)
          setShowDetailModal(false)
        }
      } else {
        setError(data.error ?? 'Transition failed')
      }
    } catch {
      setError('Transition failed')
    }
  }, [businessId, fetchRules, selectedRule])

  const markNotificationsRead = useCallback(async (ids?: string[]) => {
    try {
      await fetch(`/api/automations/notifications?businessId=${businessId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: ids
          ? JSON.stringify({ notificationIds: ids })
          : JSON.stringify({ markAllRead: true }),
      })
      fetchNotifications()
    } catch {
      // silent
    }
  }, [businessId, fetchNotifications])

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <section>
      {isManager && (
        <div className="mb-5 flex justify-end">
          <button
            onClick={() => setShowCreateModal(true)}
            data-tour-id="new-rule"
            className="flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-medium text-white hover:bg-primary/80"
          >
            <Plus className="size-4" /> New Rule
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="mb-5 flex gap-1 rounded-lg border border-border bg-muted/60 p-1">
        {(['rules', 'runs', 'notifications'] as const).map((t) => (
          <button
            key={t}
            onClick={() => {
              setTab(t)
              if (t === 'notifications') markNotificationsRead()
            }}
            className={`flex items-center gap-2 rounded-md px-4 py-2 text-[13px] font-medium transition-colors ${
              tab === t ? 'bg-card text-primary shadow-sm' : 'text-foreground/75 hover:text-primary'
            }`}
          >
            {t === 'rules' && <Bot className="size-4" />}
            {t === 'runs' && <Clock className="size-4" />}
            {t === 'notifications' && (
              <span className="relative">
                <Bell className="size-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-2 -top-2 flex size-4 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-white">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </span>
            )}
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive">{error}</div>
      )}

      {/* Rules tab */}
      {tab === 'rules' && (
        loading ? (
          <div className="py-16 text-center text-[13px] text-muted-foreground">Loading automations...</div>
        ) : rules.length === 0 ? (
          <div className="py-16 text-center">
            <Bot className="mx-auto mb-3 size-10 text-muted-foreground/50" />
            <p className="text-[13px] text-muted-foreground">No automation rules yet.</p>
            {isManager && (
              <button onClick={() => setShowCreateModal(true)} className="mt-3 text-[13px] font-medium text-primary hover:underline">
                Create your first rule
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="px-4 py-3 font-medium text-foreground/75">Name</th>
                  <th className="px-4 py-3 font-medium text-foreground/75">Trigger</th>
                  <th className="px-4 py-3 font-medium text-foreground/75">Actions</th>
                  <th className="px-4 py-3 font-medium text-foreground/75">Status</th>
                  <th className="px-4 py-3 font-medium text-foreground/75">Runs</th>
                  <th className="px-4 py-3 font-medium text-foreground/75"></th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id} className="border-b border-border last:border-0 hover:bg-muted/50">
                    <td className="px-4 py-3 font-medium text-foreground">{rule.name}</td>
                    <td className="px-4 py-3 text-foreground/75">{rule.trigger_type}</td>
                    <td className="px-4 py-3 text-foreground/75">{rule.actions.length}</td>
                    <td className="px-4 py-3"><StatusBadge status={rule.status} /></td>
                    <td className="px-4 py-3 text-foreground/75">{rule.run_count}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => { setSelectedRule(rule); setShowDetailModal(true); fetchRuns(rule.id) }}
                        className="text-foreground/75 hover:text-primary"
                      >
                        <ChevronRight className="size-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* AI Suggestions */}
      {tab === 'rules' && isManager && (
        <div className="mt-6">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[14px] font-medium text-foreground">
              <Sparkles className="mr-1 inline size-4 text-primary" />
              AI Suggestions
            </h3>
            <button
              onClick={fetchSuggestions}
              disabled={loadingSuggestions}
              className="inline-flex min-h-9 items-center text-[12px] font-medium text-primary hover:underline disabled:opacity-50"
            >
              {loadingSuggestions ? 'Generating...' : suggestions.length > 0 ? 'Refresh' : 'Get Suggestions'}
            </button>
          </div>
          {suggestions.length > 0 ? (
            <div className="space-y-3">
              {suggestions.map((s, i) => (
                <div key={i} className="rounded-lg border border-border bg-card p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-[13px] font-medium text-foreground">{s.name}</p>
                      <p className="mt-1 text-[12px] text-foreground/75">{s.description}</p>
                    </div>
                    <button
                      onClick={() => {
                        setCreateFromSuggestion(s)
                        setShowCreateModal(true)
                      }}
                      className="rounded-md bg-primary px-3 py-1 text-[11px] font-medium text-white hover:bg-primary/80"
                    >
                      Use This
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] text-muted-foreground/80">
                    <span className="font-medium">Trigger:</span> {s.triggerType} · <span className="font-medium">Why:</span> {s.reason}
                  </p>
                </div>
              ))}
            </div>
          ) : loadingSuggestions ? (
            <div className="py-6 text-center text-[12px] text-muted-foreground">Analyzing your business data...</div>
          ) : null}
        </div>
      )}

      {/* Runs tab */}
      {tab === 'runs' && (
        <div className="py-16 text-center text-[13px] text-muted-foreground">
          Select a rule from the Rules tab to view its run history.
        </div>
      )}

      {/* Notifications tab */}
      {tab === 'notifications' && (
        notifications.length === 0 ? (
          <div className="py-16 text-center">
            <Bell className="mx-auto mb-3 size-10 text-muted-foreground/50" />
            <p className="text-[13px] text-muted-foreground">No notifications yet.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`rounded-lg border p-4 ${n.read ? 'border-border bg-card' : 'border-primary/30 bg-muted/50'}`}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-[13px] font-medium text-foreground">{n.title}</p>
                    <p className="mt-1 text-[12px] text-foreground/75">{n.message}</p>
                  </div>
                  {!n.read && <span className="size-2 rounded-full bg-primary" />}
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground/80">{new Date(n.created_at).toLocaleString()}</p>
              </div>
            ))}
          </div>
        )
      )}

      {/* Detail Modal */}
      {showDetailModal && selectedRule && (
        <RuleDetailModal
          rule={selectedRule}
          runs={runs}
          isManager={isManager}
          onClose={() => { setShowDetailModal(false); setSelectedRule(null) }}
          onTransition={transitionRule}
          onRefreshRuns={() => fetchRuns(selectedRule.id)}
        />
      )}

      {/* Create Modal */}
      {showCreateModal && isManager && (
        <CreateRuleModal
          businessId={businessId}
          suggestion={createFromSuggestion}
          onClose={() => { setShowCreateModal(false); setCreateFromSuggestion(null) }}
          onCreated={() => { setShowCreateModal(false); setCreateFromSuggestion(null); fetchRules() }}
        />
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: AutomationStatus }) {
  const styles: Record<AutomationStatus, string> = {
    draft: 'bg-muted/60 text-foreground/75',
    pending_approval: 'bg-warning/12 text-warning',
    approved: 'bg-info/12 text-info',
    active: 'bg-success/12 text-success',
    paused: 'bg-warning/14 text-warning',
    disabled: 'bg-destructive/10 text-destructive',
    archived: 'bg-muted/60 text-muted-foreground/80',
  }
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${styles[status]}`}>
      {status.replace('_', ' ')}
    </span>
  )
}

function RunStatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    queued: 'bg-muted/60 text-foreground/75',
    processing: 'bg-info/12 text-info',
    succeeded: 'bg-success/12 text-success',
    failed: 'bg-destructive/10 text-destructive',
    skipped: 'bg-warning/12 text-warning',
  }
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${styles[status] ?? 'bg-muted/60 text-foreground/75'}`}>
      {status}
    </span>
  )
}

function RuleDetailModal({
  rule,
  runs,
  isManager,
  onClose,
  onTransition,
  onRefreshRuns,
}: {
  rule: AutomationRule
  runs: AutomationRun[]
  isManager: boolean
  onClose: () => void
  onTransition: (id: string, transition: AutomationStatus, extra?: { rejectionReason?: string }) => void
  onRefreshRuns: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[80vh] overflow-y-auto rounded-2xl bg-card p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[18px] font-semibold text-foreground">{rule.name}</h3>
          <button onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-lg text-lg leading-none text-foreground/75 hover:bg-muted hover:text-foreground">&times;</button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-4 text-[13px]">
          <div>
            <span className="text-foreground/75">Trigger:</span>{' '}
            <span className="font-medium text-foreground">{rule.trigger_type}</span>
          </div>
          <div>
            <span className="text-foreground/75">Status:</span>{' '}
            <StatusBadge status={rule.status} />
          </div>
          <div>
            <span className="text-foreground/75">Conditions:</span>{' '}
            <span className="font-medium text-foreground">{rule.conditions.length}</span>
          </div>
          <div>
            <span className="text-foreground/75">Actions:</span>{' '}
            <span className="font-medium text-foreground">{rule.actions.length}</span>
          </div>
          <div>
            <span className="text-foreground/75">Total runs:</span>{' '}
            <span className="font-medium text-foreground">{rule.run_count}</span>
          </div>
          {rule.description && (
            <div className="col-span-2">
              <span className="text-foreground/75">Description:</span>{' '}
              <span className="text-foreground">{rule.description}</span>
            </div>
          )}
        </div>

        {/* Lifecycle actions */}
        {isManager && (
          <div className="mb-4 flex flex-wrap gap-2">
            {rule.status === 'draft' && (
              <button onClick={() => onTransition(rule.id, 'pending_approval')} className="rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium text-white hover:bg-primary/80">
                Submit for Approval
              </button>
            )}
            {rule.status === 'pending_approval' && (
              <>
                <button onClick={() => onTransition(rule.id, 'approved')} className="rounded-lg bg-success px-3 py-1.5 text-[12px] font-medium text-background hover:opacity-90">
                  <CheckCircle className="mr-1 inline size-3" /> Approve
                </button>
                <button onClick={() => onTransition(rule.id, 'draft', { rejectionReason: 'Needs revision' })} className="rounded-lg bg-destructive px-3 py-1.5 text-[12px] font-medium text-white hover:opacity-90">
                  <XCircle className="mr-1 inline size-3" /> Reject
                </button>
              </>
            )}
            {rule.status === 'active' && (
              <button onClick={() => onTransition(rule.id, 'paused')} className="rounded-lg bg-warning px-3 py-1.5 text-[12px] font-medium text-background hover:opacity-90">
                <Pause className="mr-1 inline size-3" /> Pause
              </button>
            )}
            {rule.status === 'paused' && (
              <button onClick={() => onTransition(rule.id, 'active')} className="rounded-lg bg-success px-3 py-1.5 text-[12px] font-medium text-background hover:opacity-90">
                <Play className="mr-1 inline size-3" /> Resume
              </button>
            )}
            {rule.status !== 'archived' && (
              <button onClick={() => onTransition(rule.id, 'archived')} className="rounded-lg border border-border px-3 py-1.5 text-[12px] font-medium text-foreground/75 hover:bg-muted/60">
                <Trash2 className="mr-1 inline size-3" /> Archive
              </button>
            )}
          </div>
        )}

        {/* Run history */}
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-[14px] font-medium text-foreground">Recent Runs</h4>
            <button onClick={onRefreshRuns} className="inline-flex min-h-9 items-center text-[12px] text-primary hover:underline">
              <RotateCcw className="mr-1 inline size-3" /> Refresh
            </button>
          </div>
          {runs.length === 0 ? (
            <p className="py-4 text-center text-[12px] text-muted-foreground">No runs yet.</p>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-left text-[12px]">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <th className="px-3 py-2 font-medium text-foreground/75">Status</th>
                    <th className="px-3 py-2 font-medium text-foreground/75">Source</th>
                    <th className="px-3 py-2 font-medium text-foreground/75">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.slice(0, 20).map((run) => (
                    <tr key={run.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2"><RunStatusBadge status={run.status} /></td>
                      <td className="px-3 py-2 text-foreground/75">{run.source}</td>
                      <td className="px-3 py-2 text-foreground/75">{new Date(run.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function CreateRuleModal({
  businessId,
  suggestion,
  onClose,
  onCreated,
}: {
  businessId: string
  suggestion?: AutomationSuggestion | null
  onClose: () => void
  onCreated: () => void
}) {
  const [name, setName] = useState(suggestion?.name ?? '')
  const [description, setDescription] = useState(suggestion?.description ?? '')
  const [triggerType, setTriggerType] = useState<TriggerType>(suggestion?.triggerType ?? 'order.created')
  const [actionType, setActionType] = useState<AutomationActionType>(suggestion?.actions?.[0]?.type ?? 'notify_staff')
  const [actionTitle, setActionTitle] = useState((suggestion?.actions?.[0]?.params as any)?.title ?? '')
  const [actionMessage, setActionMessage] = useState((suggestion?.actions?.[0]?.params as any)?.message ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async () => {
    if (!name.trim()) { setError('Name is required'); return }
    setSubmitting(true)
    setError(null)
    try {
      const actionParams: Record<string, unknown> = {}
      if (actionType === 'notify_staff' || actionType === 'send_message') {
        actionParams.title = actionTitle
        actionParams.message = actionMessage
      }
      if (actionType === 'publish_content') {
        actionParams.content_id = '00000000-0000-0000-0000-000000000000' // placeholder
      }

      const res = await fetch(`/api/automations?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          description: description || undefined,
          trigger_type: triggerType,
          conditions: [],
          actions: [{ type: actionType, params: actionParams }],
        }),
      })
      const data = await res.json()
      if (data.ok) {
        onCreated()
      } else {
        setError(data.error ?? 'Failed to create rule')
      }
    } catch {
      setError('Failed to create rule')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-card p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-4 text-[18px] font-semibold text-foreground">New Automation Rule</h3>

        {error && <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive">{error}</div>}

        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-[12px] font-medium text-foreground/75">Name *</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-border px-3 py-2 text-[13px]" placeholder="e.g. Welcome new customers" />
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-medium text-foreground/75">Description</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-lg border border-border px-3 py-2 text-[13px]" rows={2} />
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-medium text-foreground/75">Trigger *</label>
            <select value={triggerType} onChange={(e) => setTriggerType(e.target.value as TriggerType)} className="w-full rounded-lg border border-border px-3 py-2 text-[13px]">
              {TRIGGER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-medium text-foreground/75">Action *</label>
            <select value={actionType} onChange={(e) => setActionType(e.target.value as AutomationActionType)} className="w-full rounded-lg border border-border px-3 py-2 text-[13px]">
              {AUTOMATION_ACTION_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          {(actionType === 'notify_staff' || actionType === 'send_message') && (
            <>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-foreground/75">Title *</label>
                <input value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} className="w-full rounded-lg border border-border px-3 py-2 text-[13px]" placeholder="Notification title" />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-foreground/75">Message *</label>
                <textarea value={actionMessage} onChange={(e) => setActionMessage(e.target.value)} className="w-full rounded-lg border border-border px-3 py-2 text-[13px]" rows={3} placeholder="Use {{field}} for template variables" />
              </div>
            </>
          )}
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-[13px] font-medium text-foreground/75 hover:bg-muted/60">Cancel</button>
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="rounded-lg bg-primary px-4 py-2 text-[13px] font-medium text-white hover:bg-primary/80 disabled:opacity-50"
          >
            {submitting ? 'Creating...' : 'Create Rule'}
          </button>
        </div>
      </div>
    </div>
  )
}
