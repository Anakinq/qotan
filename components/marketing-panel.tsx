'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Megaphone,
  Plus,
  Calendar,
  Send,
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  ChevronRight,
} from 'lucide-react'

import type { BusinessRole } from '@/lib/types/database'
import type {
  CampaignStatus,
  ContentStatus,
  MarketingChannel,
} from '@/lib/marketing/types'
import { CAMPAIGN_STATUSES, PUBLISHABLE_CHANNELS } from '@/lib/marketing/constants'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Campaign {
  id: string
  name: string
  objective: string | null
  status: CampaignStatus
  target_segment: string | null
  start_date: string | null
  end_date: string | null
  created_at: string
}

interface ContentItem {
  id: string
  campaign_id: string
  channel: MarketingChannel
  content_type: string
  body: string
  status: ContentStatus
  source: string
  scheduled_at: string | null
  created_at: string
}

interface Props {
  businessId: string
  role: BusinessRole
}

// ---------------------------------------------------------------------------
// Status helpers
// ---------------------------------------------------------------------------

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-600',
  pending_approval: 'bg-yellow-100 text-yellow-700',
  approved: 'bg-blue-100 text-blue-700',
  scheduled: 'bg-purple-100 text-purple-700',
  publishing: 'bg-orange-100 text-orange-700',
  published: 'bg-green-100 text-green-700',
  partially_published: 'bg-amber-100 text-amber-700',
  failed: 'bg-red-100 text-red-700',
  cancelled: 'bg-gray-100 text-gray-500',
  queued: 'bg-gray-100 text-gray-600',
  processing: 'bg-blue-100 text-blue-700',
  sent: 'bg-green-100 text-green-700',
}

const STATUS_ICONS: Record<string, typeof Megaphone> = {
  draft: Clock,
  pending_approval: Clock,
  approved: CheckCircle2,
  scheduled: Calendar,
  publishing: Send,
  published: CheckCircle2,
  partially_published: CheckCircle2,
  failed: XCircle,
  cancelled: XCircle,
}

// ---------------------------------------------------------------------------
// Main panel
// ---------------------------------------------------------------------------

export function MarketingPanel({ businessId, role }: Props) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)

  const fetchCampaigns = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/marketing/campaigns?businessId=${businessId}`)
      const data = await res.json()
      if (data.ok) {
        setCampaigns(data.data)
      } else {
        setError(data.error ?? 'Failed to load campaigns')
      }
    } catch (e) {
      setError('Failed to load campaigns')
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchCampaigns()
  }, [fetchCampaigns])

  return (
    <section>
      <div className="mb-7 flex items-center justify-between">
        <div>
          <h2 className="text-[25px] font-semibold tracking-[-.04em]">Marketing</h2>
          <p className="mt-1 text-[13px] text-[#898a96]">
            Create campaigns, generate content with AI, and publish to your connected channels.
          </p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="flex items-center gap-2 rounded-lg bg-[#5956d6] px-4 py-2 text-[13px] font-medium text-white shadow-sm hover:bg-[#4f4bc9]"
        >
          <Plus className="size-4" />
          New Campaign
        </button>
      </div>

      {error && (
        <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-[13px] text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="py-16 text-center text-[13px] text-[#898a96]">Loading campaigns...</div>
      ) : campaigns.length === 0 ? (
        <EmptyState onCreate={() => setShowCreateModal(true)} />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#e8e8ee] bg-white">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#eeeef2] bg-[#fafafa] text-[11px] font-semibold uppercase tracking-[.1em] text-[#9a9ba7]">
                <th className="px-4 py-3">Campaign</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Segment</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {campaigns.map((campaign) => {
                const StatusIcon = STATUS_ICONS[campaign.status] ?? Clock
                return (
                  <tr
                    key={campaign.id}
                    className="cursor-pointer border-b border-[#f4f4f7] hover:bg-[#fafaff]"
                    onClick={() => setSelectedCampaign(campaign)}
                  >
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-[#202127]">{campaign.name}</div>
                      {campaign.objective && (
                        <div className="mt-0.5 text-[12px] text-[#898a96] line-clamp-1">{campaign.objective}</div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATUS_COLORS[campaign.status] ?? ''}`}>
                        <StatusIcon className="size-3" />
                        {campaign.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-[12px] text-[#898a96]">
                      {campaign.target_segment?.replace(/_/g, ' ') ?? 'All'}
                    </td>
                    <td className="px-4 py-3.5 text-[12px] text-[#898a96]">
                      {new Date(campaign.created_at).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3.5">
                      <ChevronRight className="size-4 text-[#c4c5cf]" />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {showCreateModal && (
        <CreateCampaignModal
          businessId={businessId}
          onClose={() => setShowCreateModal(false)}
          onCreated={() => {
            setShowCreateModal(false)
            fetchCampaigns()
          }}
        />
      )}

      {selectedCampaign && (
        <CampaignDetailModal
          businessId={businessId}
          campaign={selectedCampaign}
          role={role}
          onClose={() => setSelectedCampaign(null)}
          onRefresh={() => {
            setSelectedCampaign(null)
            fetchCampaigns()
          }}
        />
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#d4d5dd] bg-[#fafafa] py-20">
      <Megaphone className="mb-4 size-10 text-[#c4c5cf]" />
      <p className="text-[14px] font-medium text-[#202127]">No campaigns yet</p>
      <p className="mt-1 text-[13px] text-[#898a96]">Create your first campaign to start marketing to your customers.</p>
      <button
        onClick={onCreate}
        className="mt-5 flex items-center gap-2 rounded-lg bg-[#5956d6] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#4f4bc9]"
      >
        <Plus className="size-4" />
        New Campaign
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Create campaign modal
// ---------------------------------------------------------------------------

function CreateCampaignModal({
  businessId,
  onClose,
  onCreated,
}: {
  businessId: string
  onClose: () => void
  onCreated: () => void
}) {
  const [name, setName] = useState('')
  const [objective, setObjective] = useState('')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    setSubmitting(true)
    setError(null)

    try {
      const res = await fetch(`/api/marketing/campaigns?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), objective: objective.trim() || undefined, description: description.trim() || undefined }),
      })
      const data = await res.json()
      if (data.ok) {
        onCreated()
      } else {
        setError(data.error ?? 'Failed to create campaign')
        setSubmitting(false)
      }
    } catch {
      setError('Failed to create campaign')
      setSubmitting(false)
    }
  }

  return (
    <Modal onClose={onClose}>
      <h3 className="text-[16px] font-semibold">New Campaign</h3>
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#656671]">Name *</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-[#e8e8ee] px-3 py-2 text-[13px] outline-none focus:border-[#5956d6]"
            placeholder="e.g. Summer Sale 2026"
            autoFocus
          />
        </div>
        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#656671]">Objective</label>
          <textarea
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            className="w-full rounded-lg border border-[#e8e8ee] px-3 py-2 text-[13px] outline-none focus:border-[#5956d6]"
            placeholder="What's the goal of this campaign?"
            rows={2}
          />
        </div>
        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#656671]">Description</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-[#e8e8ee] px-3 py-2 text-[13px] outline-none focus:border-[#5956d6]"
            placeholder="Internal notes about this campaign"
            rows={2}
          />
        </div>
        {error && <div className="rounded-lg bg-red-50 p-2 text-[12px] text-red-600">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-[#e8e8ee] px-4 py-2 text-[13px] font-medium text-[#656671] hover:bg-[#f7f7fa]">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!name.trim() || submitting}
            className="rounded-lg bg-[#5956d6] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#4f4bc9] disabled:opacity-50"
          >
            {submitting ? 'Creating...' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Campaign detail modal
// ---------------------------------------------------------------------------

function CampaignDetailModal({
  businessId,
  campaign,
  role,
  onClose,
  onRefresh,
}: {
  businessId: string
  campaign: Campaign
  role: BusinessRole
  onClose: () => void
  onRefresh: () => void
}) {
  const [contents, setContents] = useState<ContentItem[]>([])
  const [loadingContent, setLoadingContent] = useState(true)
  const [showGenerateModal, setShowGenerateModal] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`/api/marketing/content?businessId=${businessId}&campaignId=${campaign.id}`)
        const data = await res.json()
        if (data.ok) setContents(data.data)
      } catch {}
      setLoadingContent(false)
    }
    load()
  }, [businessId, campaign.id])

  async function handleStatusTransition(newStatus: string) {
    setActionLoading(newStatus)
    try {
      const res = await fetch(`/api/marketing/campaigns/${campaign.id}?businessId=${businessId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      })
      const data = await res.json()
      if (data.ok) onRefresh()
    } catch {}
    setActionLoading(null)
  }

  const canSubmitForApproval = campaign.status === 'draft'
  const canApprove = campaign.status === 'pending_approval' && (role === 'owner' || role === 'admin')
  const canCancel = !['published', 'cancelled', 'partially_published', 'failed'].includes(campaign.status)
  const canPublish = campaign.status === 'approved'

  return (
    <Modal onClose={onClose}>
      <div className="flex items-start justify-between">
        <div>
          <h3 className="text-[16px] font-semibold">{campaign.name}</h3>
          {campaign.objective && <p className="mt-1 text-[13px] text-[#898a96]">{campaign.objective}</p>}
        </div>
        <StatusBadge status={campaign.status} />
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        {canSubmitForApproval && (
          <ActionButton
            label="Submit for Approval"
            loading={actionLoading === 'pending_approval'}
            onClick={() => handleStatusTransition('pending_approval')}
            color="blue"
          />
        )}
        {canApprove && (
          <ActionButton
            label="Approve"
            loading={actionLoading === 'approved'}
            onClick={() => handleStatusTransition('approved')}
            color="green"
          />
        )}
        {canPublish && (
          <button
            onClick={() => setShowGenerateModal(true)}
            className="flex items-center gap-1.5 rounded-lg bg-[#5956d6] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#4f4bc9]"
          >
            <Sparkles className="size-3.5" />
            Generate Content
          </button>
        )}
        {canCancel && (
          <ActionButton
            label="Cancel"
            loading={actionLoading === 'cancelled'}
            onClick={() => handleStatusTransition('cancelled')}
            color="red"
          />
        )}
      </div>

      <div className="mt-6">
        <h4 className="mb-3 text-[13px] font-semibold text-[#202127]">Content ({contents.length})</h4>
        {loadingContent ? (
          <p className="text-[12px] text-[#898a96]">Loading content...</p>
        ) : contents.length === 0 ? (
          <p className="text-[12px] text-[#898a96]">No content items yet. Use AI generation or create manually.</p>
        ) : (
          <div className="space-y-2">
            {contents.map((item) => (
              <ContentListItem key={item.id} item={item} />
            ))}
          </div>
        )}
      </div>

      {showGenerateModal && (
        <GenerateContentModal
          businessId={businessId}
          campaignId={campaign.id}
          onClose={() => setShowGenerateModal(false)}
          onGenerated={() => {
            setShowGenerateModal(false)
            onRefresh()
          }}
        />
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Generate content modal
// ---------------------------------------------------------------------------

function GenerateContentModal({
  businessId,
  campaignId,
  onClose,
  onGenerated,
}: {
  businessId: string
  campaignId: string
  onClose: () => void
  onGenerated: () => void
}) {
  const [channel, setChannel] = useState<MarketingChannel>('telegram')
  const [hints, setHints] = useState('')
  const [generating, setGenerating] = useState(false)
  const [result, setResult] = useState<{ subject: string | null; body: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function handleGenerate() {
    setGenerating(true)
    setError(null)
    setResult(null)

    try {
      const res = await fetch(`/api/marketing/content/generate?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignId, channel, hints: hints.trim() || undefined }),
      })
      const data = await res.json()
      if (data.ok) {
        setResult(data.data)
      } else {
        setError(data.error ?? 'Generation failed')
      }
    } catch {
      setError('Generation failed')
    }
    setGenerating(false)
  }

  async function handleSave() {
    if (!result) return
    setSaving(true)

    try {
      const res = await fetch(`/api/marketing/content?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId,
          channel,
          subject: result.subject,
          body: result.body,
          contentType: channel === 'email' ? 'email' : 'text',
        }),
      })
      const data = await res.json()
      if (data.ok) {
        onGenerated()
      } else {
        setError(data.error ?? 'Failed to save content')
      }
    } catch {
      setError('Failed to save content')
    }
    setSaving(false)
  }

  return (
    <Modal onClose={onClose}>
      <h3 className="text-[16px] font-semibold">Generate Content</h3>
      <div className="mt-4 space-y-4">
        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#656671]">Channel</label>
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value as MarketingChannel)}
            className="w-full rounded-lg border border-[#e8e8ee] px-3 py-2 text-[13px] outline-none"
          >
            {PUBLISHABLE_CHANNELS.map((ch) => (
              <option key={ch} value={ch}>{ch.charAt(0).toUpperCase() + ch.slice(1)}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[12px] font-medium text-[#656671]">Hints (optional)</label>
          <textarea
            value={hints}
            onChange={(e) => setHints(e.target.value)}
            className="w-full rounded-lg border border-[#e8e8ee] px-3 py-2 text-[13px] outline-none focus:border-[#5956d6]"
            placeholder="Any guidance for the AI (e.g. 'focus on new arrivals')"
            rows={2}
          />
        </div>

        {!result && (
          <button
            onClick={handleGenerate}
            disabled={generating}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#5956d6] px-4 py-2.5 text-[13px] font-medium text-white hover:bg-[#4f4bc9] disabled:opacity-50"
          >
            <Sparkles className="size-4" />
            {generating ? 'Generating...' : 'Generate with AI'}
          </button>
        )}

        {result && (
          <div className="rounded-lg border border-[#e8e8ee] bg-[#fafafa] p-3">
            {result.subject && (
              <div className="mb-2 text-[12px] font-medium text-[#656671]">Subject: {result.subject}</div>
            )}
            <div className="whitespace-pre-wrap text-[13px] text-[#202127]">{result.body}</div>
          </div>
        )}

        {error && <div className="rounded-lg bg-red-50 p-2 text-[12px] text-red-600">{error}</div>}

        {result && (
          <div className="flex justify-end gap-2">
            <button
              onClick={handleGenerate}
              disabled={generating}
              className="rounded-lg border border-[#e8e8ee] px-4 py-2 text-[13px] font-medium text-[#656671] hover:bg-[#f7f7fa]"
            >
              Regenerate
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="rounded-lg bg-[#5956d6] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#4f4bc9] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Content'}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Shared sub-components
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: string }) {
  const StatusIcon = STATUS_ICONS[status] ?? Clock
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${STATUS_COLORS[status] ?? 'bg-gray-100 text-gray-600'}`}>
      <StatusIcon className="size-3" />
      {status.replace(/_/g, ' ')}
    </span>
  )
}

function ContentListItem({ item }: { item: ContentItem }) {
  const channelLabel = item.channel.charAt(0).toUpperCase() + item.channel.slice(1)
  return (
    <div className="flex items-center justify-between rounded-lg border border-[#f0f0f4] bg-[#fafafa] px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-medium text-[#202127]">{channelLabel}</span>
          <span className="text-[11px] text-[#c4c5cf]">/</span>
          <span className="text-[12px] text-[#898a96]">{item.content_type}</span>
          {item.source === 'ai_generated' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-1.5 py-0.5 text-[10px] font-medium text-purple-600">
              <Sparkles className="size-2.5" /> AI
            </span>
          )}
        </div>
        <p className="mt-0.5 line-clamp-1 text-[12px] text-[#898a96]">{item.body}</p>
      </div>
      <StatusBadge status={item.status} />
    </div>
  )
}

function ActionButton({
  label,
  loading,
  onClick,
  color,
}: {
  label: string
  loading: boolean
  onClick: () => void
  color: 'blue' | 'green' | 'red'
}) {
  const colors = {
    blue: 'bg-blue-600 hover:bg-blue-700 text-white',
    green: 'bg-green-600 hover:bg-green-700 text-white',
    red: 'bg-white border border-red-200 text-red-600 hover:bg-red-50',
  }
  return (
    <button
      onClick={onClick}
      disabled={loading}
      className={`rounded-lg px-3 py-1.5 text-[12px] font-medium ${colors[color]} disabled:opacity-50`}
    >
      {loading ? '...' : label}
    </button>
  )
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}
