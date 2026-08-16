export const CONNECTOR_TYPES = ['csv', 'excel', 'website', 'shopify', 'woocommerce'] as const

export const MAX_CONNECTOR_DISPLAY_NAME_LENGTH = 200

export const CONNECTOR_ENTITY_TYPES = ['product', 'customer', 'order', 'inventory'] as const

export const CONNECTOR_SYNC_STATUSES = ['pending', 'running', 'completed', 'failed', 'cancelled'] as const

export const CONNECTOR_RECORD_STATUSES = ['accepted', 'rejected', 'review', 'skipped'] as const

/** Default low-stock threshold applied when an inventory record omits one. */
export const DEFAULT_CONNECTOR_LOW_STOCK_THRESHOLD = 5

/** Hard cap on the number of canonical records a single sync job may process. */
export const MAX_CONNECTOR_RECORDS_PER_JOB = 2000

/** In-band payload size cap for the reference connector (256 KB). */
export const MAX_CONNECTOR_PAYLOAD_SIZE = 256 * 1024

/** Canonical product images are capped server-side; the UI mirrors this for preview. */
export const MAX_CONNECTOR_PRODUCT_IMAGES = 12

/** Phase 6: variant, attribute and media caps mirror the canonical RPC bounds. */
export const MAX_CONNECTOR_PRODUCT_VARIANTS = 50
export const MAX_CONNECTOR_PRODUCT_ATTRIBUTES = 100
export const MAX_CONNECTOR_PRODUCT_MEDIA = 24

/** 500 max per job guards canonical-total recomputation and order-item loops. */
export const MAX_CONNECTOR_ORDER_ITEMS = 50
