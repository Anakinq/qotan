import { z } from 'zod'

export const signInSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
})

export const signUpSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
  fullName: z.string().min(2, 'Full name is required').max(120),
  businessName: z.string().min(2, 'Business name is required').max(120).optional(),
})

export const businessSchema = z.object({
  name: z.string().min(2, 'Business name is required').max(120),
  slug: z
    .string()
    .min(2, 'Slug is required')
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug can only contain lowercase letters, numbers, and hyphens')
    .optional(),
  description: z.string().max(500).optional(),
})

export const updateBusinessSchema = businessSchema.partial()

export const inviteMemberSchema = z.object({
  email: z.string().email('Valid email is required'),
  role: z.enum(['admin', 'staff']).default('staff'),
})

export const updateMemberRoleSchema = z.object({
  role: z.enum(['owner', 'admin', 'staff']),
})

// ---------------------------------------------------------------------------
// Phase 2 — Business core
// ---------------------------------------------------------------------------

const uuidString = z.string().uuid('Valid id is required')
const nameField = z.string().trim().min(1, 'Name is required').max(160, 'Name is too long')
const notesField = z.string().trim().max(2000, 'Notes are too long').optional()
const moneyField = z.number().min(0, 'Amount cannot be negative').max(1_000_000_000, 'Amount is too large')

// CATEGORIES
export const categoryCreateSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(120, 'Category name is too long'),
  description: z.string().trim().max(500).optional(),
})

export const categoryUpdateSchema = z
  .object({
    name: z.string().trim().min(1, 'Category name is required').max(120, 'Category name is too long').optional(),
    description: z.string().trim().max(500).optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .refine((value) => value.name !== undefined || value.description !== undefined || value.status !== undefined, {
    message: 'At least one field is required',
  })

// PRODUCTS
export const productCreateSchema = z.object({
  name: nameField,
  description: z.string().trim().max(2000).optional(),
  sku: z.string().trim().max(100).optional(),
  price: moneyField,
  currency: z.string().trim().length(3, 'Currency must be a 3-letter code').default('NGN'),
  categoryId: uuidString.optional().nullable(),
  images: z.array(z.string().url('Image URLs must be valid').or(z.string().trim().min(1))).max(12).optional(),
  availability: z.enum(['available', 'unavailable']).optional(),
  /** Business-sensitive cost input (Phase 6). Manager-only at the API layer. */
  costPrice: moneyField.nullable().optional(),
})

export const productUpdateSchema = z
  .object({
    name: nameField.optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    sku: z.string().trim().max(100).nullable().optional(),
    price: moneyField.optional(),
    currency: z.string().trim().length(3, 'Currency must be a 3-letter code').optional(),
    categoryId: uuidString.nullable().optional(),
    images: z.array(z.string()).max(12).optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
    availability: z.enum(['available', 'unavailable']).optional(),
    /** Business-sensitive cost input (Phase 6). Manager-only at the API layer. */
    costPrice: moneyField.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const productListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  categoryId: uuidString.optional(),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  availability: z.enum(['available', 'unavailable']).optional(),
  sort: z.enum(['newest', 'oldest', 'name', 'price_asc', 'price_desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

// ---------------------------------------------------------------------------
// Phase 6 — product intelligence mutations (manager-gated at the API layer)
// ---------------------------------------------------------------------------

export const productVariantCreateSchema = z.object({
  name: z.string().trim().max(200).nullable().optional(),
  sku: z.string().trim().max(100).nullable().optional(),
  price: moneyField.nullable().optional(),
  costPrice: moneyField.nullable().optional(),
  options: z.record(z.string().trim().max(200)).optional(),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
})

export const productAttributeCreateSchema = z.object({
  name: z.string().trim().min(1, 'Attribute name is required').max(100),
  value: z.string().trim().min(1, 'Attribute value is required').max(500),
})

export const productMediaCreateSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, 'Media URL is required')
    .max(2048)
    .refine((value) => /^https?:\/\//i.test(value), 'Media URL must start with http(s)'),
  mediaType: z.enum(['image', 'video', 'other']).default('image'),
  altText: z.string().trim().max(300).nullable().optional(),
  position: z.number().int().min(0).max(9999).optional(),
  isPrimary: z.boolean().optional(),
})

// INVENTORY
export const inventoryMovementTypeSchema = z.enum(['RESTOCK', 'SALE', 'MANUAL_ADJUSTMENT', 'RETURN', 'CORRECTION'])

export const inventoryUpdateSchema = z
  .object({
    delta: z.number().int('Quantity must be a whole number').min(-1_000_000).max(1_000_000).optional(),
    movementType: inventoryMovementTypeSchema.optional(),
    reason: z.string().trim().max(500).optional(),
    lowStockThreshold: z.number().int().min(0).max(1_000_000).optional(),
  })
  .refine(
    (value) =>
      (value.delta !== undefined && value.movementType !== undefined) || value.lowStockThreshold !== undefined,
    { message: 'Provide a delta with a movement type, or a new low-stock threshold' },
  )
  .refine((value) => value.delta === undefined || value.delta !== 0, { message: 'Delta cannot be zero' })

export const inventoryListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['in_stock', 'low_stock', 'out_of_stock', 'unavailable']).optional(),
  sort: z.enum(['name', 'quantity_asc', 'quantity_desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

// CUSTOMERS
export const customerCreateSchema = z.object({
  name: nameField,
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email('Valid email is required').max(254).optional(),
  address: z.string().trim().max(500).optional(),
  notes: notesField,
})

export const customerUpdateSchema = z
  .object({
    name: nameField.optional(),
    phone: z.string().trim().max(30).nullable().optional(),
    email: z.string().trim().email('Valid email is required').max(254).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    notes: notesField,
    status: z.enum(['active', 'inactive']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const customerListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

// ORDERS
export const orderItemInputSchema = z.object({
  productId: uuidString,
  quantity: z.number().int('Quantity must be a whole number').min(1, 'Quantity must be at least 1').max(9999),
})

export const orderCreateSchema = z.object({
  customerId: uuidString,
  items: z.array(orderItemInputSchema).min(1, 'At least one item is required').max(50),
  discount: moneyField.default(0),
  notes: notesField,
  currency: z.string().trim().length(3).default('NGN'),
})

export const orderUpdateSchema = z
  .object({
    status: z.enum(['pending', 'confirmed', 'processing', 'ready', 'completed', 'cancelled']).optional(),
    paymentStatus: z.enum(['unpaid', 'pending', 'paid', 'failed', 'refunded']).optional(),
    notes: notesField,
  })
  .refine((value) => value.status !== undefined || value.paymentStatus !== undefined || value.notes !== undefined, {
    message: 'At least one field is required',
  })
  .refine((value) => !(value.status !== undefined && value.paymentStatus !== undefined), {
    message: 'Update either the status or the payment status in a single request',
  })

export const orderListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['pending', 'confirmed', 'processing', 'ready', 'completed', 'cancelled']).optional(),
  paymentStatus: z.enum(['unpaid', 'pending', 'paid', 'failed', 'refunded']).optional(),
  sort: z.enum(['newest', 'oldest']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

// ---------------------------------------------------------------------------
// Phase 3 — Business knowledge & intelligence layer
// ---------------------------------------------------------------------------

const timeField = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be in HH:mm format')

export const businessProfileUpdateSchema = z
  .object({
    phone: z.string().trim().max(30).nullable().optional(),
    email: z.string().trim().email('Valid email is required').max(254).nullable().optional(),
    website: z
      .string()
      .trim()
      .max(500)
      .refine((value) => value === '' || /^https?:\/\/.+/i.test(value), 'Website must start with http(s)://')
      .nullable()
      .optional(),
    address: z.string().trim().max(500).nullable().optional(),
    city: z.string().trim().max(120).nullable().optional(),
    state: z.string().trim().max(120).nullable().optional(),
    country: z.string().trim().length(2, 'Country must be a 2-letter code').nullable().optional(),
    timezone: z.string().trim().max(80).nullable().optional(),
    currency: z.string().trim().length(3, 'Currency must be a 3-letter code').nullable().optional(),
    industry: z.string().trim().max(120).nullable().optional(),
    supportEmail: z.string().trim().email('Valid email is required').max(254).nullable().optional(),
    supportPhone: z.string().trim().max(30).nullable().optional(),
    socialLinks: z
      .object({})
      .catchall(z.string().url('Social links must be valid URLs').or(z.string().trim().min(1)))
      .nullable()
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const businessHoursCreateSchema = z.object({
  dayOfWeek: z.number().int().min(1, 'Day must be between 1 (Monday) and 7 (Sunday)').max(7),
  openTime: timeField,
  closeTime: timeField,
  isClosed: z.boolean().optional(),
  label: z.string().trim().max(60).nullable().optional(),
})

export const businessHoursUpdateSchema = z
  .object({
    dayOfWeek: z.number().int().min(1).max(7).optional(),
    openTime: timeField.optional(),
    closeTime: timeField.optional(),
    isClosed: z.boolean().optional(),
    label: z.string().trim().max(60).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const deliveryConfigSchema = z
  .object({
    deliveryAvailable: z.boolean().optional(),
    deliveryFee: moneyField.optional(),
    freeDeliveryThreshold: moneyField.nullable().optional(),
    estimatedMinutes: z.number().int().min(1).max(10080).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const deliveryZoneCreateSchema = z.object({
  name: z.string().trim().min(1, 'Zone name is required').max(120),
  fee: moneyField,
  freeDeliveryThreshold: moneyField.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  isActive: z.boolean().optional(),
})

export const deliveryZoneUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    fee: moneyField.optional(),
    freeDeliveryThreshold: moneyField.nullable().optional(),
    estimatedMinutes: z.number().int().min(1).max(10080).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const paymentInfoSchema = z
  .object({
    acceptedMethods: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    bankName: z.string().trim().max(120).nullable().optional(),
    accountName: z.string().trim().max(160).nullable().optional(),
    accountNumber: z.string().trim().regex(/^[0-9]{6,20}$/, 'Account number must be 6–20 digits').nullable().optional(),
    paymentInstructions: z.string().trim().max(4000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const paystackSettingsSchema = z.object({
  secretKey: z
    .string()
    .trim()
    .min(8, 'Enter your Paystack secret key')
    .max(255, 'That key looks too long')
    .regex(/^sk_/, 'Paystack secret keys start with "sk_"'),
})

export const faqCreateSchema = z.object({
  question: z.string().trim().min(1, 'Question is required').max(500),
  answer: z.string().trim().min(1, 'Answer is required').max(5000),
  category: z.string().trim().max(60).nullable().optional(),
  position: z.number().int().min(0).max(9999).optional(),
})

export const faqUpdateSchema = z
  .object({
    question: z.string().trim().min(1).max(500).optional(),
    answer: z.string().trim().min(1).max(5000).optional(),
    category: z.string().trim().max(60).nullable().optional(),
    isActive: z.boolean().optional(),
    position: z.number().int().min(0).max(9999).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const faqListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(60).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export const policyCreateSchema = z.object({
  type: z.enum(['return', 'refund', 'cancellation', 'delivery', 'payment', 'privacy', 'customer_service', 'other']),
  title: z.string().trim().min(1, 'Title is required').max(200),
  content: z.string().trim().min(1, 'Content is required').max(20000),
})

export const policyUpdateSchema = z
  .object({
    type: z.enum(['return', 'refund', 'cancellation', 'delivery', 'payment', 'privacy', 'customer_service', 'other']).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    content: z.string().trim().min(1).max(20000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const policyListQuerySchema = z.object({
  type: z.enum(['return', 'refund', 'cancellation', 'delivery', 'payment', 'privacy', 'customer_service', 'other']).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export const documentListQuerySchema = z.object({
  status: z.enum(['uploaded', 'processing', 'ready', 'failed']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export const knowledgeSearchSchema = z.object({
  query: z.string().trim().min(1, 'Query is required').max(200),
  limit: z.coerce.number().int().min(1).max(50).default(10),
})

// ---------------------------------------------------------------------------
// Phase 4.1 — AI customer agent foundation
// ---------------------------------------------------------------------------

export const aiAgentSettingsUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    agentName: z.string().trim().min(1, 'Agent name is required').max(60).optional(),
    greeting: z.string().trim().min(1, 'Greeting is required').max(300).optional(),
    tone: z.string().trim().min(1, 'Tone is required').max(60).optional(),
    instructions: z.string().trim().max(4000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const channelTypeSchema = z.enum([
  'web',
  'telegram',
  'whatsapp',
  'instagram',
  'facebook',
  'x',
  'tiktok',
  'email',
  'whapi',
])

export const aiConversationCreateSchema = z.object({
  customerId: uuidString.nullable().optional(),
  externalId: z.string().trim().max(200).nullable().optional(),
  channel: channelTypeSchema.default('web'),
  title: z.string().trim().max(200).nullable().optional(),
})

export const aiConversationUpdateSchema = z
  .object({
    status: z.enum(['open', 'closed', 'waiting_for_customer', 'waiting_for_business', 'escalated', 'resolved']).optional(),
    title: z.string().trim().max(200).nullable().optional(),
    assigned_to: z.string().uuid().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' })

export const aiConversationListQuerySchema = z.object({
  status: z.enum(['open', 'closed', 'waiting_for_customer', 'waiting_for_business', 'escalated', 'resolved']).optional(),
  channel: channelTypeSchema.optional(),
  assigned_to: z.string().uuid().optional(),
  unread: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export const aiMessageSendSchema = z.object({
  content: z.string().trim().min(1, 'Message cannot be empty').max(4000, 'Message is too long'),
})

// ---------------------------------------------------------------------------
// Phase 4.4A — generic channel connections
// ---------------------------------------------------------------------------

export const channelConnectionCreateSchema = z.object({
  channel: channelTypeSchema,
  displayName: z.string().trim().max(200).nullable().optional(),
  externalAccountId: z.string().trim().max(300).nullable().optional(),
})

export const channelConnectionUpdateSchema = z
  .object({
    displayName: z.string().trim().max(200).nullable().optional(),
    externalAccountId: z.string().trim().max(300).nullable().optional(),
    enabled: z.boolean().nullable().optional(),
    /** Per-direction control (Phase 4.4F). Lifecycle status is NOT settable. */
    inboundEnabled: z.boolean().nullable().optional(),
    outboundEnabled: z.boolean().nullable().optional(),
  })
  .refine(
    (value) =>
      value.displayName !== undefined ||
      value.externalAccountId !== undefined ||
      value.enabled !== undefined ||
      value.inboundEnabled !== undefined ||
      value.outboundEnabled !== undefined,
    { message: 'At least one field is required' },
  )

// ---------------------------------------------------------------------------
// Phase 4.4E — connection provisioning, verification and webhook registration
// ---------------------------------------------------------------------------

/** Secret material is never validated against a provider grammar: providers
 * change token shapes and any false rejection would lock a manager out. Only
 * the bounds that keep Vault and logs sane are enforced here. */
const channelSecretField = z.string().trim().min(1, 'Secret cannot be empty').max(2048)

export const channelSecretsWriteSchema = z
  .object({
    inboundSecret: channelSecretField.nullable().optional(),
    metaAppSecret: channelSecretField.nullable().optional(),
    outboundSecret: channelSecretField.nullable().optional(),
  })
  .refine(
    (value) =>
      value.inboundSecret !== undefined ||
      value.metaAppSecret !== undefined ||
      value.outboundSecret !== undefined,
    { message: 'At least one secret is required' },
  )

export const channelVerifySchema = z.object({
  externalAccountId: z.string().trim().max(300).nullable().optional(),
})

export const channelWebhookRegisterSchema = z.object({
  url: z.string().url().optional(),
})

// ---------------------------------------------------------------------------
// Phase 4.4G — channel inbox: conversation list, thread, read state, operator send
// ---------------------------------------------------------------------------

/** Bounded page sizes keep list scans predictable. */
export const channelConversationListQuerySchema = z.object({
  channel: channelTypeSchema.optional(),
  status: z.enum(['open', 'closed', 'waiting_for_customer', 'waiting_for_business', 'escalated', 'resolved']).optional(),
  assigned_to: z.string().uuid().optional(),
  unread: z.coerce.boolean().optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

/** Operator send payload. clientMessageId is an idempotency key that must be a
 * UUID so the partial unique index can dedupe retried submits. */
export const channelOperatorSendSchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(4000, 'Message is too long'),
  clientMessageId: uuidString,
})

// ---------------------------------------------------------------------------
// Phase 5 — Qotan Connect connector framework
// ---------------------------------------------------------------------------

export const connectorTypeSchema = z.enum(['csv', 'excel', 'website', 'shopify', 'woocommerce'])

export const connectorConnectionCreateSchema = z.object({
  connectorType: connectorTypeSchema,
  displayName: z.string().trim().max(200).nullable().optional(),
})

/** Managers may rename or toggle a connection. Lifecycle status is server-driven. */
export const connectorConnectionUpdateSchema = z
  .object({
    displayName: z.string().trim().max(200).nullable().optional(),
    enabled: z.boolean().nullable().optional(),
  })
  .refine((value) => value.displayName !== undefined || value.enabled !== undefined, {
    message: 'At least one field is required',
  })

/** Connector credential envelope. Material is never echoed back or logged. */
export const connectorSecretWriteSchema = z
  .object({
    apiKey: z.string().trim().min(1, 'Credential cannot be empty').max(2048).nullable().optional(),
    accessToken: z.string().trim().min(1, 'Credential cannot be empty').max(4096).nullable().optional(),
    refreshToken: z.string().trim().min(1, 'Credential cannot be empty').max(4096).nullable().optional(),
    webhookSecret: z.string().trim().min(1, 'Credential cannot be empty').max(2048).nullable().optional(),
    username: z.string().trim().min(1, 'Credential cannot be empty').max(200).nullable().optional(),
    password: z.string().trim().min(1, 'Credential cannot be empty').max(2048).nullable().optional(),
  })
  .refine(
    (value) =>
      value.apiKey !== undefined ||
      value.accessToken !== undefined ||
      value.refreshToken !== undefined ||
      value.webhookSecret !== undefined ||
      value.username !== undefined ||
      value.password !== undefined,
    { message: 'At least one credential is required' },
  )

/** In-band source payload for the reference connector (256 KB cap). */
export const connectorSourceSchema = z.object({
  text: z.string().min(1, 'Source payload is required').max(256 * 1024, 'Source payload is too large'),
  format: z.enum(['csv', 'json']),
})

export const connectorSyncSchema = z.object({
  source: connectorSourceSchema,
  direction: z.enum(['source_to_qotan']).default('source_to_qotan'),
  preview: z.boolean().default(false),
})

export const connectorJobListQuerySchema = z.object({
  connectionId: uuidString.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

// ---------------------------------------------------------------------------
// Phase 7 — Marketing Engine
// ---------------------------------------------------------------------------

const marketingChannel = z.enum(['telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'email'])
const targetSegment = z.enum(['all', 'new', 'active', 'inactive', 'high_value', 'frequent', 'at_risk'])
const contentType = z.enum(['text', 'image_caption', 'email', 'link_post'])
const campaignStatus = z.enum([
  'draft', 'pending_approval', 'approved', 'publishing',
  'published', 'partially_published', 'failed', 'cancelled',
])
const contentStatus = z.enum([
  'draft', 'pending_approval', 'approved', 'scheduled',
  'publishing', 'published', 'partially_published', 'failed', 'cancelled',
])

export const campaignCreateSchema = z.object({
  name: z.string().trim().min(1, 'Campaign name is required').max(200),
  objective: z.string().trim().max(2000).optional(),
  description: z.string().trim().max(2000).optional(),
  targetSegment: targetSegment.optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional(),
})

export const campaignUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  objective: z.string().trim().max(2000).optional(),
  description: z.string().trim().max(2000).optional(),
  targetSegment: targetSegment.optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional(),
  status: campaignStatus.optional(),
  cancelReason: z.string().trim().max(1000).optional(),
}).refine(
  (v) => Object.keys(v).length > 0,
  { message: 'At least one field is required' },
)

export const contentCreateSchema = z.object({
  campaignId: uuidString,
  channel: marketingChannel,
  contentType: contentType.optional(),
  subject: z.string().trim().max(200).optional(),
  body: z.string().trim().min(1, 'Content body is required').max(4000),
  hashtags: z.array(z.string().trim().max(50)).max(30).optional(),
  mediaUrls: z.array(z.string().url()).max(10).optional(),
  productIds: z.array(uuidString).max(20).optional(),
})

export const contentUpdateSchema = z.object({
  subject: z.string().trim().max(200).optional(),
  body: z.string().trim().min(1).max(4000).optional(),
  hashtags: z.array(z.string().trim().max(50)).max(30).optional(),
  mediaUrls: z.array(z.string().url()).max(10).optional(),
  productIds: z.array(uuidString).max(20).optional(),
  status: contentStatus.optional(),
  rejectionReason: z.string().trim().max(1000).optional(),
  scheduledAt: z.string().datetime().optional(),
  timezone: z.string().trim().max(50).optional(),
}).refine(
  (v) => Object.keys(v).length > 0,
  { message: 'At least one field is required' },
)

export const contentGenerateSchema = z.object({
  campaignId: uuidString,
  channel: marketingChannel,
  productIds: z.array(uuidString).max(20).optional(),
  hints: z.string().trim().max(500).optional(),
})

// ---------------------------------------------------------------------------
// Phase 8 — Business Intelligence & Analytics
// ---------------------------------------------------------------------------

export const analyticsQuerySchema = z
  .object({
    period: z.enum(['today', '7d', '30d', '90d', '12m']).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD').optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD').optional(),
  })
  .refine((v) => v.period !== undefined || (v.from !== undefined && v.to !== undefined), {
    message: 'Provide a period preset or custom from/to dates',
  })

export const analyticsExportSchema = z.object({
  section: z.enum(['revenue', 'profit', 'sales', 'inventory', 'customer', 'marketing']),
  period: z.enum(['today', '7d', '30d', '90d', '12m']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
})

export const advisorMessageSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      }),
    )
    .max(20)
    .optional(),
})

// ---------------------------------------------------------------------------
// Phase 13 — Teach QOTAN
// ---------------------------------------------------------------------------

export const teachCreateSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(2000),
})

export const teachProposalIdParamSchema = z.object({
  proposalId: z.string().uuid('Invalid proposal ID'),
})

export const teachConfirmRejectSchema = z.object({
  action: z.enum(['confirm', 'reject']),
})
