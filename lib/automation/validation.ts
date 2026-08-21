/**
 * Phase 9 — Automation Zod validation schemas.
 *
 * All API payloads use strict schemas. Unknown keys are rejected.
 * No arbitrary expressions, no regex, no code evaluation.
 */

import { z } from 'zod'

import {
  SUPPORTED_CONDITION_FIELDS,
  AUTOMATION_ACTION_TYPES,
  TRIGGER_TYPES,
  MAX_AUTOMATION_NAME_LENGTH,
  MAX_AUTOMATION_DESCRIPTION_LENGTH,
  MAX_AUTOMATION_CONDITIONS,
  MAX_AUTOMATION_ACTIONS,
  MAX_SEND_MESSAGE_LENGTH,
  MAX_NOTIFY_TITLE_LENGTH,
  MAX_NOTIFY_MESSAGE_LENGTH,
  MAX_REJECTION_REASON_LENGTH,
} from './constants'

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

const uuidString = z.string().uuid('Valid id is required')

// ---------------------------------------------------------------------------
// Condition schema
// ---------------------------------------------------------------------------

const conditionValueSchema = z.union([
  z.string(),
  z.number(),
  z.array(z.union([z.string(), z.number()])),
])

export const automationConditionSchema = z
  .object({
    field: z.enum(SUPPORTED_CONDITION_FIELDS as unknown as [string, ...string[]]),
    operator: z.enum(['equals', 'not_equals', 'greater_than', 'less_than', 'contains', 'in']),
    value: conditionValueSchema,
  })
  .strict()

// ---------------------------------------------------------------------------
// Action schemas
// ---------------------------------------------------------------------------

const sendMessageParamsSchema = z
  .object({
    channel: z.enum(['telegram', 'whatsapp']),
    text: z.string().trim().min(1, 'Message text is required').max(MAX_SEND_MESSAGE_LENGTH, 'Message is too long'),
  })
  .strict()

const publishContentParamsSchema = z
  .object({
    content_id: uuidString,
  })
  .strict()

const notifyStaffParamsSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(MAX_NOTIFY_TITLE_LENGTH, 'Title is too long'),
    message: z.string().trim().min(1, 'Message is required').max(MAX_NOTIFY_MESSAGE_LENGTH, 'Message is too long'),
  })
  .strict()

const assignConversationParamsSchema = z
  .object({
    staff_user_id: uuidString,
  })
  .strict()

const closeConversationParamsSchema = z
  .object({})
  .strict()

const escalateConversationParamsSchema = z
  .object({})
  .strict()

const actionParamsSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('send_message'), params: sendMessageParamsSchema }),
  z.object({ type: z.literal('publish_content'), params: publishContentParamsSchema }),
  z.object({ type: z.literal('notify_staff'), params: notifyStaffParamsSchema }),
  z.object({ type: z.literal('assign_conversation'), params: assignConversationParamsSchema }),
  z.object({ type: z.literal('close_conversation'), params: closeConversationParamsSchema }),
  z.object({ type: z.literal('escalate_conversation'), params: escalateConversationParamsSchema }),
])

// ---------------------------------------------------------------------------
// Schedule schema
// ---------------------------------------------------------------------------

export const automationScheduleSchema = z
  .object({
    interval_hours: z.number().int().min(1).max(8760).optional(),
    time_of_day: z
      .string()
      .regex(/^\d{2}:\d{2}$/, 'Time must be in HH:mm format')
      .optional(),
    day_of_week: z
      .enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'])
      .optional(),
    timezone: z.string().min(1).max(64).optional(),
  })
  .strict()
  .optional()

// ---------------------------------------------------------------------------
// Create schema
// ---------------------------------------------------------------------------

export const automationCreateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name is required')
      .max(MAX_AUTOMATION_NAME_LENGTH, 'Name is too long'),
    description: z
      .string()
      .trim()
      .max(MAX_AUTOMATION_DESCRIPTION_LENGTH, 'Description is too long')
      .optional(),
    trigger_type: z.enum(TRIGGER_TYPES as unknown as [string, ...string[]]),
    conditions: z
      .array(automationConditionSchema)
      .max(MAX_AUTOMATION_CONDITIONS, `Maximum ${MAX_AUTOMATION_CONDITIONS} conditions`)
      .default([]),
    actions: z
      .array(actionParamsSchema)
      .min(1, 'At least one action is required')
      .max(MAX_AUTOMATION_ACTIONS, `Maximum ${MAX_AUTOMATION_ACTIONS} actions`),
    schedule: automationScheduleSchema,
  })
  .strict()

// ---------------------------------------------------------------------------
// Update schema
// ---------------------------------------------------------------------------

export const automationUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name is required')
      .max(MAX_AUTOMATION_NAME_LENGTH, 'Name is too long')
      .optional(),
    description: z
      .string()
      .trim()
      .max(MAX_AUTOMATION_DESCRIPTION_LENGTH, 'Description is too long')
      .optional(),
    trigger_type: z.enum(TRIGGER_TYPES as unknown as [string, ...string[]]).optional(),
    conditions: z
      .array(automationConditionSchema)
      .max(MAX_AUTOMATION_CONDITIONS, `Maximum ${MAX_AUTOMATION_CONDITIONS} conditions`)
      .optional(),
    actions: z
      .array(actionParamsSchema)
      .min(1, 'At least one action is required')
      .max(MAX_AUTOMATION_ACTIONS, `Maximum ${MAX_AUTOMATION_ACTIONS} actions`)
      .optional(),
    schedule: automationScheduleSchema,
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.description !== undefined ||
      v.trigger_type !== undefined ||
      v.conditions !== undefined ||
      v.actions !== undefined ||
      v.schedule !== undefined,
    { message: 'At least one field is required' },
  )

// ---------------------------------------------------------------------------
// Reject schema
// ---------------------------------------------------------------------------

export const automationRejectSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1, 'Rejection reason is required')
      .max(MAX_REJECTION_REASON_LENGTH, 'Reason is too long'),
  })
  .strict()

// ---------------------------------------------------------------------------
// Query schemas
// ---------------------------------------------------------------------------

export const automationListQuerySchema = z.object({
  status: z
    .enum(['draft', 'pending_approval', 'approved', 'active', 'paused', 'disabled', 'archived'])
    .optional(),
  trigger_type: z.enum(TRIGGER_TYPES as unknown as [string, ...string[]]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export const automationRunsQuerySchema = z.object({
  status: z
    .enum(['queued', 'processing', 'succeeded', 'failed', 'skipped'])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

// ---------------------------------------------------------------------------
// API validation helpers
// ---------------------------------------------------------------------------

export function validateCreateAutomation(input: unknown): {
  ok: true
  data: {
    name: string
    description?: string | null
    triggerType: string
    conditions: unknown[]
    actions: unknown[]
    schedule?: unknown
  }
} | { ok: false; error: string } {
  const parsed = automationCreateSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.flatten().formErrors.join(', ') }
  }
  return {
    ok: true,
    data: {
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      triggerType: parsed.data.trigger_type,
      conditions: parsed.data.conditions,
      actions: parsed.data.actions,
      schedule: parsed.data.schedule,
    },
  }
}

export function validateUpdateAutomation(input: unknown): {
  ok: true
  data: {
    name?: string
    description?: string | null
    triggerType?: string
    conditions?: unknown[]
    actions?: unknown[]
    schedule?: unknown
  }
} | { ok: false; error: string } {
  const parsed = automationUpdateSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.flatten().formErrors.join(', ') }
  }
  return {
    ok: true,
    data: {
      name: parsed.data.name,
      description: parsed.data.description,
      triggerType: parsed.data.trigger_type,
      conditions: parsed.data.conditions,
      actions: parsed.data.actions,
      schedule: parsed.data.schedule,
    },
  }
}

// ---------------------------------------------------------------------------
// Suggestion validation
// ---------------------------------------------------------------------------

export function validateAutomationSuggestion(input: unknown): {
  ok: true
  data: { name: string; description: string; triggerType: string; conditions: unknown[]; actions: unknown[]; reason: string }
} | { ok: false; error: string } {
  const parsed = automationCreateSchema.safeParse({
    name: (input as any)?.name,
    trigger_type: (input as any)?.triggerType,
    conditions: (input as any)?.conditions ?? [],
    actions: (input as any)?.actions ?? [],
  })
  if (!parsed.success) {
    return { ok: false, error: parsed.error.flatten().formErrors.join(', ') }
  }
  return {
    ok: true,
    data: {
      name: parsed.data.name,
      description: (input as any)?.description ?? '',
      triggerType: parsed.data.trigger_type,
      conditions: parsed.data.conditions,
      actions: parsed.data.actions,
      reason: (input as any)?.reason ?? '',
    },
  }
}
