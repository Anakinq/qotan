# Phase 3: UI Integration Guide

This document outlines the work needed to transform Qotan's dashboard from a UI mockup into a real data-driven application connected to Supabase.

## Overview

Currently, [components/qotan-dashboard.tsx](../components/qotan-dashboard.tsx) is a single monolithic component with hardcoded mock data:
- Mock products array
- Mock conversations
- Mock orders and customers
- Inline state management
- No real business data fetching

Phase 3 transforms this into:
- Modular business-scoped components
- Real data fetching from Supabase via protected API
- Business context propagation
- Team collaboration features

---

## Architecture Pattern

### Component Hierarchy

```
Dashboard (server component)
├── BusinessContext (provides current businessId)
├── DashboardLayout
│   ├── Sidebar (with business switcher)
│   ├── Header (with user menu)
│   └── MainContent
│       ├── ProductsView → ProductsContainer → useProducts()
│       ├── ConversationsView → ConversationsContainer → useConversations()
│       ├── OrdersView → OrdersContainer → useOrders()
│       ├── CustomersView → CustomersContainer → useCustomers()
│       ├── SettingsView → SettingsContainer → useSettings()
│       └── IntegrationsView (already modular)
```

### Data Flow

```
UserContext (auth session)
    ↓
BusinessContext (current business)
    ↓
useProducts() hook (fetches from /api/businesses/[id]/products)
    ↓
ProductsView (renders with real data)
```

---

## Phase 3.1: API Endpoints & Data Models

### Step 1: Create Database Tables

Add to `supabase/migrations/003_business_data_tables.sql`:

```sql
-- Products
create table if not exists public.products (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  sku text not null,
  description text,
  price numeric not null,
  currency text default 'NGN',
  stock_quantity integer not null default 0,
  status text default 'active',
  category text,
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(business_id, sku)
);

-- Orders
create table if not exists public.orders (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_number text not null,
  customer_id uuid references public.customers(id),
  status text default 'pending',
  total_amount numeric not null,
  paid_amount numeric default 0,
  payment_status text default 'pending',
  shipping_address text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(business_id, order_number)
);

-- Order Items
create table if not exists public.order_items (
  id uuid primary key default uuid_generate_v4(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id),
  quantity integer not null,
  unit_price numeric not null,
  created_at timestamptz not null default now()
);

-- Customers
create table if not exists public.customers (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  email text not null,
  phone_number text,
  full_name text not null,
  location text,
  total_orders integer default 0,
  total_spent numeric default 0,
  status text default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(business_id, email)
);

-- Conversations
create table if not exists public.conversations (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid references public.customers(id),
  channel text not null,
  subject text,
  status text default 'open',
  unread_count integer default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Messages
create table if not exists public.messages (
  id uuid primary key default uuid_generate_v4(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_type text not null,
  sender_id uuid,
  content text not null,
  created_at timestamptz not null default now()
);

-- Create indexes
create index if not exists idx_products_business on public.products(business_id);
create index if not exists idx_orders_business on public.orders(business_id);
create index if not exists idx_customers_business on public.customers(business_id);
create index if not exists idx_conversations_business on public.conversations(business_id);

-- Add RLS policies
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.customers enable row level security;
alter table public.conversations enable row level security;

create policy "products viewable to business members"
  on public.products for select using (
    exists (select 1 from public.business_members 
      where business_members.business_id = products.business_id 
      and business_members.user_id = auth.uid())
  );

create policy "orders viewable to business members"
  on public.orders for select using (
    exists (select 1 from public.business_members 
      where business_members.business_id = orders.business_id 
      and business_members.user_id = auth.uid())
  );

create policy "customers viewable to business members"
  on public.customers for select using (
    exists (select 1 from public.business_members 
      where business_members.business_id = customers.business_id 
      and business_members.user_id = auth.uid())
  );

create policy "conversations viewable to business members"
  on public.conversations for select using (
    exists (select 1 from public.business_members 
      where business_members.business_id = conversations.business_id 
      and business_members.user_id = auth.uid())
  );
```

### Step 2: Create API Endpoints

Create API routes for CRUD operations:

#### Products
- `GET /api/businesses/[businessId]/products` - List products (paginated)
- `POST /api/businesses/[businessId]/products` - Create product (admins/owners)
- `PATCH /api/businesses/[businessId]/products/[productId]` - Update product (admins/owners)
- `DELETE /api/businesses/[businessId]/products/[productId]` - Delete product (owners)

#### Orders
- `GET /api/businesses/[businessId]/orders` - List orders (paginated)
- `POST /api/businesses/[businessId]/orders` - Create order
- `PATCH /api/businesses/[businessId]/orders/[orderId]` - Update order status
- `GET /api/businesses/[businessId]/orders/[orderId]` - Get order details

#### Customers
- `GET /api/businesses/[businessId]/customers` - List customers (paginated)
- `POST /api/businesses/[businessId]/customers` - Create customer
- `PATCH /api/businesses/[businessId]/customers/[customerId]` - Update customer

#### Conversations
- `GET /api/businesses/[businessId]/conversations` - List conversations (paginated)
- `POST /api/businesses/[businessId]/conversations` - Create conversation
- `GET /api/businesses/[businessId]/conversations/[conversationId]/messages` - Get messages
- `POST /api/businesses/[businessId]/conversations/[conversationId]/messages` - Send message

---

## Phase 3.2: Client-Side Data Hooks

Create React hooks in `lib/hooks/`:

### `useProducts.ts`
```typescript
export function useProducts(businessId: string) {
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    const fetchProducts = async () => {
      try {
        const response = await authClient.apiCall(
          `/api/businesses/${businessId}/products?page=1&pageSize=50`
        )
        if (response.ok) {
          setProducts(response.data)
        } else {
          setError(response.error)
        }
      } finally {
        setLoading(false)
      }
    }
    fetchProducts()
  }, [businessId])

  return { products, loading, error }
}
```

### `useOrders.ts`, `useCustomers.ts`, `useConversations.ts`
Similar pattern for other data models.

---

## Phase 3.3: Component Refactoring

### Step 1: Extract Business Context

```typescript
// lib/context/business-context.ts
import { createContext, useContext } from 'react'

interface BusinessContextType {
  businessId: string
  businessName: string
  role: 'owner' | 'admin' | 'staff'
}

const BusinessContext = createContext<BusinessContextType | null>(null)

export function useBusinessContext() {
  const context = useContext(BusinessContext)
  if (!context) {
    throw new Error('useBusinessContext must be used within BusinessProvider')
  }
  return context
}

export function BusinessProvider({ children, value }) {
  return (
    <BusinessContext.Provider value={value}>
      {children}
    </BusinessContext.Provider>
  )
}
```

### Step 2: Refactor Dashboard Component

Split `qotan-dashboard.tsx` into smaller components:

```
components/
  qotan-dashboard.tsx (main component)
  dashboard-layout.tsx (sidebar, header, layout)
  business-switcher.tsx (dropdown to select business)
  user-menu.tsx (user profile menu)
  views/
    products-view.tsx (container component)
    conversations-view.tsx (container component)
    orders-view.tsx (container component)
    customers-view.tsx (container component)
    settings-view.tsx (container component)
    integrations-view.tsx (refactored)
  ui/
    (existing shadcn components)
```

### Step 3: Implement ProductsView

```typescript
// components/views/products-view.tsx
export function ProductsView() {
  const { businessId } = useBusinessContext()
  const { products, loading, error } = useProducts(businessId)

  if (loading) return <div>Loading products...</div>
  if (error) return <div>Error loading products</div>

  return (
    <>
      <div className="mb-7 flex items-end justify-between">
        <div>
          <h2 className="text-[25px] font-semibold">Products</h2>
          <p className="mt-1 text-[13px] text-[#898a96]">
            Manage your catalog
          </p>
        </div>
        <AddProductButton />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {products.map(product => (
          <ProductCard key={product.id} product={product} />
        ))}
      </div>
    </>
  )
}
```

---

## Phase 3.4: Business Switcher

Add functionality to switch between businesses:

```typescript
// components/business-switcher.tsx
export function BusinessSwitcher() {
  const { userId } = useAuth()
  const { businesses, loading } = useBusinesses(userId)
  const [selected, setSelected] = useSelectedBusiness()

  return (
    <select
      value={selected}
      onChange={(e) => setSelected(e.target.value)}
      className="rounded-lg border border-[#e5e5eb] px-3 py-2 text-sm"
    >
      {businesses?.map(business => (
        <option key={business.id} value={business.id}>
          {business.name}
        </option>
      ))}
    </select>
  )
}
```

---

## Phase 3.5: Real-Time Updates (Optional)

Use Supabase Realtime subscriptions for live data:

```typescript
// lib/hooks/useProductsRealtime.ts
export function useProductsRealtime(businessId: string) {
  const [products, setProducts] = useState([])

  useEffect(() => {
    const supabase = createServerSupabaseClient()

    const subscription = supabase
      .from(`products:business_id=eq.${businessId}`)
      .on('*', (payload) => {
        // Handle insert/update/delete
        console.log('Change received!', payload)
      })
      .subscribe()

    return () => {
      subscription.unsubscribe()
    }
  }, [businessId])

  return { products }
}
```

---

## Phase 3.6: Form Validation & Submission

Add Zod schemas for data models:

```typescript
// lib/validation/schemas.ts (add to existing)

export const productSchema = z.object({
  name: z.string().min(1).max(255),
  sku: z.string().min(1).max(100),
  price: z.number().min(0),
  stock: z.number().min(0).int(),
  category: z.string().optional(),
  description: z.string().max(1000).optional(),
})

export const orderSchema = z.object({
  customerId: z.string().uuid(),
  items: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().min(1).int(),
  })),
})

export const customerSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1).max(255),
  phoneNumber: z.string().optional(),
})
```

---

## Phase 3.7: Testing

Create integration tests:

```typescript
// __tests__/products.integration.test.ts
describe('Products Integration', () => {
  it('should fetch products for authenticated business', async () => {
    // Login as user
    // Get business ID
    // Fetch products via API
    // Verify response structure
  })

  it('should not allow cross-business access', async () => {
    // Login as User A (Business A)
    // Try to fetch Business B products
    // Verify 403 Forbidden
  })
})
```

---

## Implementation Order

1. **Week 1**
   - [ ] Create database tables (migration 003)
   - [ ] Create API endpoints for products & customers
   - [ ] Create `useProducts` and `useCustomers` hooks
   - [ ] Create `BusinessContext` provider

2. **Week 2**
   - [ ] Refactor `qotan-dashboard.tsx` into smaller components
   - [ ] Implement `ProductsView` with real data
   - [ ] Implement `CustomersView` with real data
   - [ ] Add business switcher component

3. **Week 3**
   - [ ] Implement `OrdersView` with real data
   - [ ] Implement `ConversationsView` with real data
   - [ ] Add real-time updates (optional)
   - [ ] Add form submission & validation

4. **Week 4**
   - [ ] Integration testing
   - [ ] Performance optimization
   - [ ] Error handling & edge cases
   - [ ] Production deployment

---

## Key Considerations

### Performance
- Implement pagination (default 20-50 items per page)
- Use React.memo for list items
- Lazy load images
- Debounce search/filter operations

### Error Handling
- Show user-friendly error messages
- Implement retry logic for failed requests
- Log errors for debugging
- Fall back to cached data when possible

### Accessibility
- Maintain semantic HTML
- Add ARIA labels
- Support keyboard navigation
- Ensure color contrast

### Security
- Validate all user input with Zod
- Sanitize user-generated content
- Implement CSRF protection
- Rate limit API endpoints

---

## Success Criteria

- [ ] Dashboard displays real data from Supabase
- [ ] Business switcher allows switching between user's businesses
- [ ] No mock data visible (all from database)
- [ ] Business isolation enforced (no cross-business data leaks)
- [ ] All CRUD operations work (create, read, update, delete)
- [ ] Real-time updates working (optional)
- [ ] Mobile responsive
- [ ] Accessibility compliant
- [ ] All tests passing

---

## Next Features After Phase 3

1. **Email Notifications**
   - New order notifications
   - Team invitations
   - Weekly digest

2. **Analytics**
   - Revenue charts
   - Product performance
   - Customer lifetime value
   - Team activity logs

3. **Advanced Search & Filtering**
   - Full-text search on products
   - Date range filters
   - Status filtering
   - Saved filters

4. **Integrations**
   - Paystack payment link generation
   - WhatsApp order notifications
   - Email marketing (SendGrid/Mailgun)
   - CRM integration

5. **Reporting & Export**
   - CSV export of orders
   - PDF invoices
   - Custom report builder
   - Scheduled email reports
