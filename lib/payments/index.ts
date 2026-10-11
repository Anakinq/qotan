/**
 * Payments module (Phase 3.1/3.2): per-business Paystack credentials, payment
 * link creation, and the provider HTTP client.
 */

export {
  PAYSTACK_BASE_URL,
  PaystackError,
  fromKobo,
  toKobo,
  generatePaymentReference,
  initializePaystackTransaction,
  verifyPaystackTransaction,
} from './paystack'
export type {
  PaystackFetchFn,
  PaystackHttpResponse,
  PaystackInitResult,
  PaystackVerifyResult,
  InitializePaystackInput,
  PaystackErrorCode,
} from './paystack'

export {
  PaymentCredentialError,
  paystackSecretName,
  writePaystackSecret,
  clearPaystackSecret,
  getPaystackSecretKey,
  isPaystackConfigured,
} from './credentials'

export {
  createPaymentLink,
  recordPaymentIntent,
  buildCustomerEmail,
  isOrderPayable,
} from './service'
export type {
  PaymentLinkOrder,
  PaymentLinkDeps,
  CreatePaymentLinkResult,
  CreatePaymentLinkFailureReason,
} from './service'
