# EYRA API

Backend foundation for EYRA, a workspace-based personal productivity and business management platform.

## Stack
- Node.js 20+
- Express 5 and TypeScript
- MongoDB Atlas with Mongoose
- Argon2id password hashing
- JWT access tokens and rotating opaque refresh tokens
- Resend-compatible transactional email delivery

## Local setup
1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` and a random `JWT_ACCESS_SECRET` of at least 32 characters.
3. Configure `RESEND_API_KEY` and a verified `EMAIL_FROM` before sending real account emails.
4. Run `npm install`.
5. Run `npm run dev`.

The API defaults to port 4000. Health endpoint: `GET /api/v1/health`.

## Authentication endpoints
- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/verify-email`
- `POST /api/v1/auth/resend-verification`
- `POST /api/v1/auth/forgot-password`
- `POST /api/v1/auth/reset-password`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`

Passwords require at least 12 characters. Access tokens are short-lived. Refresh tokens are stored only as SHA-256 hashes and rotated on use; detected reuse revokes the token family. Mobile clients should store tokens in platform-secure storage and send refresh tokens only over HTTPS.

## Account and workspace endpoints
- `GET /api/v1/account/me`
- `PATCH /api/v1/account/me`
- `GET /api/v1/workspaces` — list active memberships
- `POST /api/v1/workspaces` — create a business workspace
- `GET /api/v1/workspaces/current` — requires `x-workspace-id`
- `GET /api/v1/workspaces/members` — requires `x-workspace-id`
- `PATCH /api/v1/workspaces/members/:userId` — owner/admin
- `DELETE /api/v1/workspaces/members/:userId` — owner/admin
- `POST /api/v1/workspaces/invitations` — owner/admin; sends a 7-day invitation
- `GET /api/v1/workspaces/invitations` — owner/admin; list pending, unexpired invitations
- `DELETE /api/v1/workspaces/invitations/:invitationId` — owner/admin; revoke a pending invitation
- `POST /api/v1/workspaces/invitations/accept` — authenticated, verified invited account
- `GET /api/v1/workspaces/audit` — owner/admin; paginated workspace access audit events

Workspace selection is client-side: send the selected workspace ID in the `x-workspace-id` header on workspace-scoped requests. The server verifies active membership; a client cannot gain access by changing the header.

## Catalogue and inventory endpoints
All endpoints below require a Bearer access token and an active workspace selected with the `x-workspace-id` header.

- `GET /api/v1/catalogue/products` — paginated products, variants and stock summary
- `GET /api/v1/catalogue/products/:productId` — product and variants
- `PATCH /api/v1/catalogue/products/:productId` — update product details
- `POST /api/v1/catalogue/products/:productId/publish` — publish a product with an active variant
- `POST /api/v1/catalogue/products/:productId/archive` — archive a product and its variants
- `POST /api/v1/catalogue/products` — create a draft product with variants and opening stock
- `POST /api/v1/catalogue/products/:productId/variants` — add an independently managed variant
- `PATCH /api/v1/catalogue/variants/:variantId` — update variant SKU, attributes, pricing or status
- `PATCH /api/v1/catalogue/products/:productId` — update product details
- `POST /api/v1/catalogue/products/:productId/publish` — publish a product with an active variant
- `POST /api/v1/catalogue/products/:productId/archive` — archive product and variants
- `GET /api/v1/catalogue/inventory` — paginated inventory balances
- `POST /api/v1/catalogue/inventory/adjustments` — auditable stock adjustment
- `GET /api/v1/catalogue/inventory/transactions` — inventory ledger

Product creation accepts multiple variants. Each variant has its own SKU, selling/cost price, currency, attributes, opening stock and reorder level. SKU uniqueness is enforced per workspace. Product slugs are also unique per workspace. Stock adjustments update the balance and append a ledger entry in a MongoDB transaction; use a MongoDB replica set or Atlas deployment that supports transactions.

Permissions used by these endpoints are `catalogue:read`, `catalogue:write`, `catalogue:publish`, `inventory:read` and `inventory:write`. Workspace owners and administrators have access through the role middleware; other roles need the relevant explicit permission.

## Media storage
Configure S3-compatible object storage (for example Cloudflare R2) with:
- `S3_ENDPOINT`
- `S3_REGION` (use `auto` for R2)
- `S3_BUCKET`
- `S3_ACCESS_KEY_ID`
- `S3_SECRET_ACCESS_KEY`
- Optional `S3_PUBLIC_BASE_URL` for public asset URLs

Media endpoints (Bearer token and `x-workspace-id` required):
- `POST /api/v1/media/upload-authorizations` — create a 10-minute signed PUT upload URL
- `POST /api/v1/media/complete` — verify stored object size and content type
- `GET /api/v1/media` — list ready media in the current workspace

Allowed formats are JPEG, PNG, WebP, AVIF, MP4 and WebM. Maximum declared file size is 100 MB. The API stores metadata only; the client uploads bytes directly to object storage. Configure bucket CORS to allow the mobile/web app origins and PUT requests. Public URL delivery and image/video transformations depend on the chosen storage/CDN configuration.

## Workspace security
- Business resources must be scoped by `workspaceId` and, where applicable, `shopId`.
- Client-supplied workspace IDs must be checked against active membership.
- Enforce permissions on the server.
- Workspace owner membership cannot be changed or revoked through member-management endpoints.
- Workspace access changes, invitation creation/revocation, member joins, role/permission updates and member revocations are recorded in the workspace audit log.
- Audit log and invitation management are restricted to owners and administrators. Audit events are workspace-scoped and paginated.
- Administrators cannot invite or promote another administrator, grant wildcard permissions, or modify/remove an existing administrator. Only the owner can manage administrator access.
- Ownership transfer is not implemented yet. Invitation acceptance requires the signed-in account email to match the invitation address.
- Keep the existing M&M Luxe House production backend isolated during EYRA development and migration.

## Current limitations
- Email delivery requires Resend configuration and a verified sender.
- Email verification and password-reset links currently target the configured `APP_URL`; the mobile deep-link/web handling still needs implementation.
- Two-factor authentication, session/device management UI, automated tests, monitoring and deployment configuration are not yet implemented. Workspace invitation email delivery requires the configured Resend sender.
- This code has not yet been built or integration-tested against a live MongoDB instance. Complete testing and security review before production use.


## Catalogue imports

The workspace-scoped import API accepts CSV, XLS and XLSX files as base64 in JSON. The first worksheet is used; files are limited to 5 MB and 1,000 data rows.

### Preview

`POST /api/v1/catalogue/imports/preview`

Headers: `Authorization: Bearer <access-token>` and `x-workspace-id: <workspace-id>`.

Body:

```json
{
  "fileName": "catalogue.xlsx",
  "fileBase64": "<base64-encoded-file>"
}
```

The first worksheet must contain columns `productTitle`, `sku`, and `sellingPrice`. Optional columns: `stock`, `costPrice`, `brand`, `category`, `description`, `barcode`, `colour`, `size`, and `reorderLevel`. A few human-readable header aliases are supported (for example, `Product Title` and `Selling Price`).

Preview validates rows, detects duplicate SKUs within the file, and classifies rows as new variants, updates to existing variants, or errors. It does not mutate the catalogue.

### Inspect preview

`GET /api/v1/catalogue/imports/:importId`

Returns the import summary and row-level validation results.

### Commit

`POST /api/v1/catalogue/imports/:importId/commit`

Commits valid rows in a MongoDB transaction. New SKUs create variants under a matching product title or create a new draft product. Existing SKUs update price/cost/barcode and reconcile stock; stock changes are written to the inventory ledger. Rows with validation errors are skipped. A preview can only be committed once.

**Operational note:** MongoDB must run as a replica set or sharded cluster to support transactions. This API currently processes up to 1,000 rows synchronously; background job processing is a later scale-up task.

## Orders and payments

All order endpoints require a bearer access token and an active workspace selected with `x-workspace-id`.

- `POST /api/v1/orders` creates an order from active product variants, snapshots item names/SKUs/prices, and reserves available inventory transactionally.
- `GET /api/v1/orders` lists workspace orders with pagination and optional `status` and `paymentStatus` filters.
- `GET /api/v1/orders/:orderId` returns the order and payment history.
- `PATCH /api/v1/orders/:orderId/status` updates fulfilment status.

For M-Pesa and card orders, creation records a pending payment; it does not mark the order paid. Cash-on-delivery orders remain unpaid and do not create an online payment record. Stock is reserved at order creation.

### Payment webhook contract

`POST /api/v1/payment-webhooks/:provider`, where provider is `mpesa` or `paystack`.

The current generic adapter expects a SHA-256 HMAC hex digest of the exact raw HTTP request body in `x-eyra-signature`, using `PAYMENTS_WEBHOOK_SECRET`. The JSON body is:

```json
{
  "eventId": "provider-unique-event-id",
  "orderId": "MongoDB order id",
  "paymentReference": "provider transaction reference",
  "status": "successful",
  "amount": 8500,
  "currency": "KES"
}
```

Events are idempotent by provider and event ID. A successful event marks the payment and order paid, converts reserved stock into a sale, and writes inventory ledger entries. A failed event marks the payment failed and releases the reservation. Amount and currency must match the recorded payment.

**Provider integration is not yet production-ready:** this is an internal webhook contract, not a native Paystack or Daraja signature verifier or API client. Do not expose it to providers until provider-specific signature verification, event mapping, replay protection and sandbox tests are implemented. Configure a strong `PAYMENTS_WEBHOOK_SECRET`; never use a client-supplied payment status as proof of payment.

MongoDB transactions require a replica set or sharded cluster.


## Customer management and CRM

All customer endpoints require a bearer access token and an active workspace selected with `x-workspace-id`. Customer records are isolated by workspace; phone numbers are normalized for duplicate detection within each workspace.

- `GET /api/v1/customers` — paginated customer directory; supports a `search` query across name, phone and email.
- `POST /api/v1/customers` — create a customer with optional email, saved addresses and tags.
- `GET /api/v1/customers/:customerId` — customer profile, up to 100 most recent linked orders, and their payment records.
- `PATCH /api/v1/customers/:customerId` — update contact details, addresses or tags.
- `POST /api/v1/customers/:customerId/notes` — append an internal customer note with author and timestamp.

New orders automatically find or create a customer using the normalized phone number and link the order to that customer. The order retains its own customer and delivery snapshot so historical receipts and fulfilment details do not change when the customer profile is edited. The CRM order count includes all created orders, regardless of payment state; it is not a paid-sales metric.

Customer read and write operations use `customers:read` and `customers:write`. Workspace owners and administrators have access through the existing role middleware; other roles require the relevant explicit permission.


## Finance and business analytics

All finance endpoints require authentication and an active workspace. They use `finance:read` or `finance:write`; workspace owners and administrators have access through the role middleware.

- `GET /api/v1/finance/summary` — paid sales grouped by currency, order counts and value by payment status, expenses grouped by currency and paid/unpaid status, payment totals by provider/status/currency, and top products by paid order sales.
- `GET /api/v1/finance/payments` — paginated payment ledger; optional `status` and `provider` filters.
- `GET /api/v1/finance/expenses` — paginated expense ledger; optional `category`, `status`, `from` and `to` filters.
- `POST /api/v1/finance/expenses` — record an expense.
- `PATCH /api/v1/finance/expenses/:expenseId` — update an expense.

The summary accepts optional ISO date filters, for example `?from=2026-01-01&to=2026-01-31`. Sales are based only on orders whose payment status is confirmed as paid; pending or failed payment requests are not counted as revenue. Expense reports distinguish paid and unpaid records. Payment listing is read-only: these endpoints cannot manually mark a payment as successful.

**Accounting limitations:** the current reports are operational summaries, not statutory accounts or a complete profit-and-loss statement. Product cost of goods sold, tax treatment, refunds and provider settlement reconciliation are not yet calculated as accounting adjustments. Do not treat sales minus expenses as net profit.


## Delivery and fulfilment

Delivery configuration and fulfilment records are isolated by workspace. All endpoints require a bearer access token and an active workspace selected with `x-workspace-id`.

- `GET /api/v1/delivery/zones` — list delivery zones; optional `active=true|false` filter.
- `POST /api/v1/delivery/zones` — create a zone with a stable key, name, fee, currency, aliases, active flag and sort order.
- `PATCH /api/v1/delivery/zones/:zoneId` — update zone configuration.
- `POST /api/v1/delivery/zones/quote` — quote a fee using an active `zoneId`.
- `PATCH /api/v1/delivery/orders/:orderId` — assign a delivery provider/rider, set a tracking reference, or advance delivery status with an optional timeline note.
- `GET /api/v1/delivery/analytics` — counts grouped by delivery status.

Zone read operations use `delivery:read`; configuration and fulfilment updates use `delivery:write`. Workspace owners and administrators have access through the role middleware; other roles need the relevant explicit permission.

When an order is created with a `delivery.zoneId`, the API resolves the active zone inside the order transaction and uses the configured zone fee instead of trusting a client-supplied fee. The zone currency must match the current order currency (KES). Existing callers that do not send a zone ID retain the legacy fee field for compatibility; clients should migrate to zone IDs and quotes.

Delivery status is tracked separately from payment status and order fulfilment status. Delivery transitions are validated; delivered and dispatched events also synchronize the corresponding order status. Updating delivery status does not mark an order paid, trigger payment notifications, or alter cash-on-delivery payment behaviour.

For M&M Luxe House, configure separate exact-match zones/aliases for the CBD, close, mid, far and outside-Nairobi bands, plus specific exceptions. Preserve the configured precedence through distinct zone keys rather than merging exception locations into broad bands. Initial fee examples to configure are CBD KES 0, close KES 300, mid KES 400, far KES 500 and outside Nairobi KES 300, with specific overrides such as Gikomba KES 200, Ngara KES 250, Kahawa West/Sukari/Wendani KES 400, Mwiki/Kasarani KES 500, Thika town/Ruaka/Waithaka KES 500, and Makongeni Thika/Limuru/Githunguri/farther KES 600. These are configuration examples, not automatically seeded zones.

A public customer tracking endpoint, courier integrations, rider accounts, proof-of-delivery uploads and automated delivery notifications are not implemented yet.


## Notifications and activity centre

Notification endpoints require authentication and an active workspace selected with `x-workspace-id`. Notifications are user-specific, workspace-scoped records; each recipient has an independent read state.

- `GET /api/v1/notifications` — paginated inbox; optional `unreadOnly=true`, `category`, `page` and `limit`.
- `GET /api/v1/notifications/unread-count` — current workspace unread count.
- `PATCH /api/v1/notifications/:notificationId/read` — mark one notification as read.
- `POST /api/v1/notifications/read-all` — mark all current-workspace notifications as read.
- `GET /api/v1/notifications/preferences` — retrieve category preferences.
- `PATCH /api/v1/notifications/preferences` — update one or more category preferences.

Supported categories are `orders`, `payments`, `inventory`, `delivery`, `workspace` and `personal`. Preferences default to enabled. Turning a category off suppresses future notifications in that category for that user and workspace; it does not delete existing notifications.

Events currently generated:
- New order created.
- Payment confirmed or failed after a verified internal payment webhook is accepted. A payment request alone does not create a payment-confirmed notification.
- Delivery status transitions.
- Inventory crosses from above its reorder level to at/below that level during a stock adjustment, or an order reservation leaves available stock at/below the reorder level.
- Workspace invitation creation, member joining, role/permission changes and member access revocation.

Notifications are filtered by workspace membership and permissions. Order, payment, inventory and delivery events are delivered only to owners/administrators or members with the relevant read permission. Workspace membership events are restricted to owners and administrators. A user's read state and preferences cannot be used to access another user's notifications.

This milestone provides an in-app notification inbox only. Push delivery (Expo/APNs/FCM), email/SMS notification channels, scheduled digests, retry queues, notification retention/cleanup and personal-workspace event producers are not implemented yet. Notification writes for order/payment/delivery events are currently performed by the API event handlers; production scale-up should move asynchronous fan-out to a durable job queue.


## Personal productivity API

Personal productivity endpoints require a valid access token and `x-workspace-id` header. They are restricted to the authenticated owner of a workspace whose type is `personal`; business workspaces and other users cannot access these records. Every query is scoped to that personal workspace.

### Projects
- `GET /api/v1/personal/projects` — list projects; optional status filter.
- `POST /api/v1/personal/projects` — create a project.
- `PATCH /api/v1/personal/projects/:projectId` — update project details or status.
- `DELETE /api/v1/personal/projects/:projectId` — archive a project without deleting its tasks.

### Tasks
- `GET /api/v1/personal/tasks` — paginated tasks; supports status, priority, projectId, dueAfter and dueBefore filters.
- `POST /api/v1/personal/tasks` — create a task, optionally linked to a personal project.
- `PATCH /api/v1/personal/tasks/:taskId` — update task details and status; completion timestamps are maintained.
- `DELETE /api/v1/personal/tasks/:taskId` — delete a task.

Tasks support priority, due/start dates, reminders, tags, checklists and sort order. Task reminders are stored as task metadata; reminder delivery is not yet scheduled.

### Calendar and reminders
- `GET /api/v1/personal/events` — list calendar events, optionally bounded by from/to.
- `POST /api/v1/personal/events` — create an event.
- `PATCH /api/v1/personal/events/:eventId` — update an event.
- `DELETE /api/v1/personal/events/:eventId` — delete an event.
- `GET /api/v1/personal/reminders` — list reminders; optional status filter.
- `POST /api/v1/personal/reminders` — create a reminder.
- `PATCH /api/v1/personal/reminders/:reminderId` — reschedule, complete or dismiss a reminder.

Event end times must follow start times. Reminder records can be managed through the API, but timed delivery, push notifications and background scheduling are not implemented in this milestone.

### Notes and routines
- `GET /api/v1/personal/notes` — list active notes; pass archived=true to include archived notes.
- `POST /api/v1/personal/notes` — create a note.
- `PATCH /api/v1/personal/notes/:noteId` — edit content, pin/unpin or archive/unarchive.
- `DELETE /api/v1/personal/notes/:noteId` — delete a note.
- `GET /api/v1/personal/routines` — list routines; optional active=true/false filter.
- `POST /api/v1/personal/routines` — create daily, weekly or monthly routine definitions.
- `PATCH /api/v1/personal/routines/:routineId` — update a routine.
- `POST /api/v1/personal/routines/:routineId/complete` — record a routine completion timestamp.
- `DELETE /api/v1/personal/routines/:routineId` — pause a routine.

Routine definitions support weekday selection, day of month, local time, timezone and date range. Recurrence evaluation, routine completion history, reminder execution and automated next-occurrence generation are not yet implemented. Note content is stored as text/Markdown; rich-text document editing and file attachments are not included.
