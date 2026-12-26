# PixelMart Server

Backend REST API and authentication server for **PixelMart**, a full-stack, multi-vendor digital product marketplace built with Express 5, TypeScript, MongoDB (Mongoose + native driver), Better Auth, Stripe, and Gemini.

## Production URLs

| Resource | URL |
| --- | --- |
| **Production API** | https://pixelmart-server-1-cv7c.onrender.com |
| **REST API Base Path** | `/api/v1` |
| **Auth Base Path** | `/api/auth` |
| **Liveness Probe** | https://pixelmart-server-1-cv7c.onrender.com/api/v1/health/live |
| **Readiness Probe** | https://pixelmart-server-1-cv7c.onrender.com/api/v1/health/ready |
| **Frontend (Vercel)** | https://pixel-mart-client-bay.vercel.app |

## Table of Contents

- [Features and Responsibilities](#features-and-responsibilities)
- [Technology Stack](#technology-stack)
- [Architecture and Folder Structure](#architecture-and-folder-structure)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Environment Variables](#environment-variables)
- [MongoDB Configuration](#mongodb-configuration)
- [Better Auth Configuration](#better-auth-configuration)
- [Authentication and Authorization](#authentication-and-authorization)
- [API Endpoint Documentation](#api-endpoint-documentation)
- [Product and Private File Upload Workflow](#product-and-private-file-upload-workflow)
- [Seller Application and Admin Approval Workflow](#seller-application-and-admin-approval-workflow)
- [Stripe Checkout Workflow](#stripe-checkout-workflow)
- [Stripe Webhook Configuration](#stripe-webhook-configuration)
- [Validation, Error Handling, and Security](#validation-error-handling-and-security)
- [Available npm Scripts](#available-npm-scripts)
- [Local Development](#local-development)
- [Production Build and Start](#production-build-and-start)
- [Deploying to Render](#deploying-to-render)
- [Health Check Endpoints](#health-check-endpoints)
- [Troubleshooting](#troubleshooting)

## Features and Responsibilities

- **Authentication & Sessions:** Email/password and Google OAuth authentication powered by Better Auth with MongoDB persistence.
- **Role-Based Access Control:** Strict middleware enforcing `buyer`, `seller`, and `admin` roles and blocking `blocked` accounts.
- **Catalog & Moderation:** Public catalog search/filtering/sorting, automatic seeding of 9 default categories when empty, seller product submission (`pending`), and Admin moderation (`approved`, `rejected` with reason, `archived`, or delete if zero sales).
- **Private File Storage:** Authenticated single-file upload (`multer`, max 250 MB) into seller-scoped private directories and access-controlled streaming download after verified payment.
- **Orders & Stripe Payments:** Server-side price, discount, and commission (`10%` platform fee / `90%` seller net) calculation, Stripe Checkout session creation with idempotency keys, webhook signature verification, duplicate-event protection, and manual-review mismatch flagging.
- **Reviews & Ratings:** Verified-purchaser-only reviews with automatic product rating recalculation and Admin audit-logged removal.
- **AI Product Finder & Chat:** Authenticated Gemini-powered recommendation and chat endpoints with safe catalog keyword fallbacks.
- **Admin Governance:** Transactional role/status updates (preventing demotion or blocking of the sole active admin), Seller application approval with Buyer session invalidation, password bootstrap for the configured Admin account, password change, and active session revocation.

## Technology Stack

| Category | Packages / Tools |
| --- | --- |
| Runtime & Language | Node.js, TypeScript `7.1.2` (`"type": "module"`, `NodeNext`) |
| HTTP Framework | Express `5.3.0` |
| Database | MongoDB (`mongodb` `7.10.1`, `mongoose` `9.13.6`) |
| Authentication | `better-auth` `1.7.30`, `@better-auth/mongo-adapter` `1.7.30` |
| Payments | `stripe` `23.4.0` |
| Validation | `zod` `4.6.7` |
| File Uploads | `multer` `2.5.0` |
| Security & Ops | `helmet`, `cors`, `express-rate-limit`, `pino-http`, `dotenv` |
| Dev Tooling | `tsx` |

## Architecture and Folder Structure

```text
pixelmart-server/
├── server.ts                          # Bootstrap, MongoDB connect, graceful shutdown (SIGINT/SIGTERM)
├── app.ts                             # Express app, Helmet, CORS, Pino, Better Auth, webhook & routes
├── tsconfig.json                      # TypeScript compiler config (outputs to dist/)
├── .env.example                       # Environment variable template (safe placeholders)
├── config/
│   ├── auth.ts                        # Better Auth config (MongoDB adapter, roles, cookies, Google OAuth)
│   ├── database.ts                    # Mongoose connect, index creation, default category seeding
│   ├── env.ts                         # Zod-validated environment schema (exits on invalid config)
│   ├── logger.ts                      # Pino logger with credential/cookie/token redaction
│   ├── mongo-client.ts                # Native MongoClient used by Better Auth and transactions
│   └── storage.ts                     # Private local storage path resolution & object stat checks
├── middleware/
│   ├── auth.middleware.ts             # requireAuth and allowRoles(...roles)
│   ├── error-handler.middleware.ts    # Zod, Multer, AppError, and generic 500 handler
│   ├── async-handler.ts               # Async helper
│   └── not-found.middleware.ts        # Not-found middleware
├── models/
│   ├── product.model.ts               # Product Mongoose schema (storageKey excluded by default)
│   └── marketplace-record.model.ts    # Polymorphic collection: order, sellerApplication, review, category, auditEvent
├── modules/
│   ├── health/                        # /api/v1/health (live, ready)
│   ├── products/                      # /api/v1/products
│   ├── sellers/                       # /api/v1/sellers
│   ├── orders/                        # /api/v1/orders
│   ├── payments/                      # /api/v1/payments (+ Stripe service & raw webhook handler)
│   ├── storage/                       # /api/v1/storage (private upload & paid download streaming)
│   ├── reviews/                       # /api/v1/reviews
│   ├── profile/                       # /api/v1/profile
│   ├── dashboard/                     # /api/v1/dashboard
│   ├── ai/                            # /api/v1/ai (Gemini recommendations & chat)
│   ├── contact/                       # /api/v1/contact
│   └── admin/                         # /api/v1/admin (moderation, users, security, overview)
├── scripts/
│   └── seed-admin.ts                  # Promotes an existing account matching ADMIN_EMAIL to admin
└── shared/
    ├── app-error.ts                   # Operational AppError class
    ├── password-policy.ts             # 6-128 chars, requires uppercase & lowercase
    ├── pricing.ts                     # Money rounding, line/order totals, 10% commission split
    └── user-identity.ts               # ObjectId / UUID / string user identity filters
```

## Prerequisites

- **Node.js** 20+ and **npm**
- **MongoDB** (local instance or MongoDB Atlas cluster — **replica set required** for multi-document transactions used by Admin approvals, role updates, and Stripe payment fulfillment)
- **Stripe** account (required in production; optional in development)
- **Google Cloud OAuth** credentials (optional; required for Google sign-in)
- **Google Gemini** API key (optional; endpoints fall back to catalog search if empty or unavailable)

## Installation

Open PowerShell in the `pixelmart-server` directory:

```powershell
git clone <your-pixelmart-server-repo-url>
Set-Location pixelmart-server
npm install
```

## Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```powershell
Copy-Item .env.example .env
```

All variables are validated at startup by `config/env.ts`. Invalid or missing required values cause the process to exit immediately.

| Variable | Required | Default | Description | Example Placeholder |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | Runtime environment (`development`, `test`, `production`). | `development` |
| `PORT` | No | `4000` | HTTP port the API listens on. | `4000` |
| `CLIENT_ORIGIN` | Yes | — | Comma-separated allowed frontend origins for CORS, Better Auth `trustedOrigins`, and Admin origin checks. | `http://localhost:3000` |
| `PUBLIC_APP_URL` | Yes | — | Public frontend URL used for Stripe Checkout `success_url` and `cancel_url`. | `http://localhost:3000` |
| `PUBLIC_API_URL` | Yes | — | Public URL of this API server. | `http://localhost:4000` |
| `TRUST_PROXY` | No | `false` | Set `"true"` behind a reverse proxy (e.g., Render) so rate limiting and cookies resolve correctly. | `false` |
| `MONGODB_URI` | Yes | — | MongoDB connection string (local or Atlas SRV URI). | `mongodb://127.0.0.1:27017` |
| `DB_NAME` | Yes | — | Target database name used by both Mongoose and Better Auth. | `pixelmart` |
| `DB_MAX_POOL_SIZE` | No | `40` | Mongoose max connection pool size (`5`–`200`). | `40` |
| `DB_MIN_POOL_SIZE` | No | `20` | Mongoose min connection pool size (`5`–`100`). | `20` |
| `AUTH_DB_MAX_POOL_SIZE` | No | `20` | Native `MongoClient` max pool size for Better Auth (`5`–`100`). | `20` |
| `LOG_LEVEL` | Yes | — | Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`). | `info` |
| `BETTER_AUTH_SECRET` | Yes | — | Secret key for signing sessions/cookies (**minimum 32 characters**). | `replace-with-a-secret-of-at-least-32-characters` |
| `BETTER_AUTH_URL` | Yes | — | Base URL of the Better Auth server (used for OAuth callback URI construction). | `http://localhost:4000` |
| `GOOGLE_CLIENT_ID` | Key required (may be `""`) | — | Google OAuth Client ID. Leave empty string `""` to disable Google sign-in. | `""` |
| `GOOGLE_CLIENT_SECRET` | Key required (may be `""`) | — | Google OAuth Client Secret. Leave empty string `""` to disable Google sign-in. | `""` |
| `GEMINI_API_KEY` | Key required (may be `""`) | — | Google Gemini API key. Leave empty string `""` to use catalog keyword fallback. | `""` |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Gemini model ID used by `/api/v1/ai/*`. | `gemini-2.5-flash` |
| `STRIPE_SECRET_KEY` | Prod: Yes / Dev: Optional | `""` | Stripe secret key (must start with `sk_`). | `sk_test_your_key_here` |
| `STRIPE_WEBHOOK_SECRET` | Prod: Yes / Dev: Optional | `""` | Stripe webhook signing secret (must start with `whsec_`). | `whsec_your_secret_here` |
| `STRIPE_CURRENCY` | No | `BDT` | Checkout currency (`BDT`, `USD`, `EUR`, or `INR`). | `BDT` |
| `STORAGE_PROVIDER` | Yes | — | Storage backend; currently only `"local"` is accepted. | `local` |
| `LOCAL_STORAGE_DIR` | Yes | — | Directory relative to server working directory for private uploaded files. | `private-storage` |
| `ADMIN_EMAIL` | Optional | `""` | Email used by `npm run seed:admin` and `/api/v1/admin/bootstrap-password`. | `admin@example.com` |
| `ADMIN_PASSWORD` | Optional | `""` | Password enabled by `POST /api/v1/admin/bootstrap-password` for `ADMIN_EMAIL` (not currently listed in `.env.example`; must meet password policy: 6–128 chars with uppercase and lowercase). | `ChangeMe123` |

## MongoDB Configuration

PixelMart opens **two** connections to the same `DB_NAME`:
1. **Mongoose** (`config/database.ts`) — Manages `products` (`Product`) and `marketplacerecords` (`MarketplaceRecord`, storing `order`, `sellerApplication`, `review`, `category`, and `auditEvent` documents). Automatically creates indexes and seeds 9 default categories (`UI Kits`, `Website Templates`, `Source Code`, `Graphics`, `Illustrations`, `E-books`, `Presentation Templates`, `Fonts`, `Audio & Video`) if no category records exist.
2. **Native MongoDB Driver** (`config/mongo-client.ts`) — Used by Better Auth (`user`, `session`, `account`, `verification` collections) and MongoDB multi-document transactions.

### Local MongoDB vs. MongoDB Atlas

- **MongoDB Atlas (recommended):** Use your `mongodb+srv://...` URI and allow your host IP (or Render outbound access). Atlas clusters support transactions out of the box.
- **Local MongoDB:** Standard `mongodb://127.0.0.1:27017` works for general browsing/auth, **but** MongoDB transactions (used in Seller approval, Admin role/status updates, and Stripe payment fulfillment) require a **replica set** (`mongod --replSet rs0` + `rs.initiate()`).

### Bootstrapping an Admin Account

1. Register or sign in with Google using the email address you want as Admin.
2. Set `ADMIN_EMAIL` in `.env`.
3. Run:

```powershell
npm run seed:admin
```

The script promotes the existing matching user to `role: "admin"` and `accountStatus: "active"`. It refuses to modify anything if zero or multiple accounts match.

## Better Auth Configuration

Configured in `config/auth.ts`:
- `basePath: "/api/auth"`, mounted in `app.ts` via `app.all("/api/auth/*splat", toNodeHandler(auth))`.
- `database: mongodbAdapter(authDb, { client: mongoClient })` with `joins: true` and `generateId: "uuid"`.
- `emailAndPassword`: enabled, `requireEmailVerification: false`, `minPasswordLength: 6`, `maxPasswordLength: 128`. A `before` hook enforces at least one uppercase and one lowercase letter on `sign-up/email`.
- Custom `user.additionalFields`:
  - `role` (`defaultValue: "buyer"`, `input: false` — cannot be self-assigned)
  - `accountStatus` (`defaultValue: "active"`, `input: false`)
  - `phone`, `bio`, `storeName` (`input: true`)
- Cookies: `httpOnly: true`, `sameSite: "lax"`, `secure: env.NODE_ENV === "production"`.
- Session cookie cache is **not** enabled, so `getSession` always reads authoritative session and role data from MongoDB.
- Google OAuth is enabled automatically when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are non-empty. Callback URI: `${BETTER_AUTH_URL}/api/auth/callback/google`.

## Authentication and Authorization

Defined in `middleware/auth.middleware.ts`:
- `requireAuth` calls `auth.api.getSession({ headers: fromNodeHeaders(req.headers) })`, rejects missing sessions (`401 UNAUTHENTICATED`), rejects `accountStatus === "blocked"` (`403 ACCOUNT_BLOCKED`), validates that `role` is one of `admin`, `seller`, or `buyer` (`403 INVALID_ROLE`), and attaches `req.authUser`.
- `allowRoles(...roles)` verifies `req.authUser.role` is included in the allowed list, otherwise returning `403`.

## API Endpoint Documentation

In addition to the Better Auth handler below, the server registers **60 REST endpoints** under Express. Standard JSON responses use `{ success: true, data: ... }` (or `{ success: false, message, code? }` on errors).

### Service & Authentication

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/` | Public | — | Returns service status and health path (`/api/v1/health/live`). |
| `ALL` | `/api/auth/*` | Handled by Better Auth | — | Better Auth endpoints (e.g., `/sign-up/email`, `/sign-in/email`, `/sign-in/social`, `/sign-out`, `/get-session`, `/callback/google`). |

### Health (`/api/v1/health`)

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/health/live` | Public | — | Liveness check (`200` with `status: "alive"`). |
| `GET` | `/api/v1/health/ready` | Public | — | Readiness check verifying MongoDB (`200 ready` / `503 not_ready`). |

### Products (`/api/v1/products`)

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/products/categories` | Public | — | List active categories (falls back to 9 built-in categories). |
| `GET` | `/api/v1/products/featured` | Public | — | Up to 6 approved products sorted by `isFeatured`, then `createdAt`. |
| `GET` | `/api/v1/products/trending` | Public | — | Up to 8 approved products sorted by `totalSales`, then `ratingAverage`. |
| `GET` | `/api/v1/products` | Public | — | Query approved products (`q`, `category`, `minPrice`, `maxPrice`, `minRating`, `fileType`, `sort`, `page`, `limit`). |
| `GET` | `/api/v1/products/by-ids` | Public | — | Fetch up to 20 approved products by comma-separated `ids`. |
| `GET` | `/api/v1/products/:slug` | Public | — | Fetch a single approved product by slug (`storageKey` omitted). |
| `GET` | `/api/v1/products/seller/mine` | Required | `seller` | List all products owned by the authenticated Seller. |
| `POST` | `/api/v1/products` | Required | `seller` | Create product (`status: "pending"`). Verifies `storageKey` prefix belongs to Seller and file size matches disk. `previewImages` defaults to `[]` (max 8 valid URLs). |
| `PATCH` | `/api/v1/products/:id` | Required | `seller` | Update own product metadata (cannot change `storageKey`); resets status to `pending`. |
| `DELETE` | `/api/v1/products/:id` | Required | `seller` | Soft-archive own product (`status: "archived"`). |

### Sellers & Applications (`/api/v1/sellers`)

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/sellers/creators/featured` | Public | — | Up to 6 non-blocked Sellers with published products. |
| `GET` | `/api/v1/sellers/creators/:sellerId` | Public | — | Public creator profile and up to 48 approved products. |
| `POST` | `/api/v1/sellers/applications` | Required | `buyer` | Submit Seller application (`storeName`, `storeDescription`, optional `portfolioUrl`/`socialUrl`). Returns `409` if latest is `pending` or `approved`. |
| `GET` | `/api/v1/sellers/applications/me` | Required | Any | Fetch authenticated user's latest Seller application. |

### Orders (`/api/v1/orders`)

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/orders/mine` | Required | `buyer` | List orders placed by the authenticated Buyer. |
| `GET` | `/api/v1/orders/seller` | Required | `seller` | List paid order line items belonging to the authenticated Seller. |
| `GET` | `/api/v1/orders/:id` | Required | `admin` / owning `buyer` / participating `seller` | Fetch order by `orderId`. |

### Payments & Stripe (`/api/v1/payments`)

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `POST` | `/api/v1/payments/stripe/webhook` | `Stripe-Signature` header | — | Raw-body Stripe webhook handler (mounted before `express.json()`). |
| `POST` | `/api/v1/payments/checkout` | Required (5 req/min) | `buyer` | Validate products, calculate totals server-side, create `pending` order and Stripe Checkout Session (`productIds`, `customerPhone`, `address`, `city`, `postCode`, `country`). |
| `GET` | `/api/v1/payments/orders/:orderId/status` | Required | Owning `buyer` | Return verified order status; syncs `pending` orders against Stripe if needed. |
| `POST` | `/api/v1/payments/orders/:orderId/cancel` | Required | `buyer` | Cancel a `pending` order and expire an open Stripe Checkout Session (never overrides already-paid orders). |

### Storage (`/api/v1/storage`)

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `POST` | `/api/v1/storage/upload` | Required | `seller` | Upload single file (`field: "file"`; ZIP, PDF, PNG, JPG, JPEG, WEBP, SVG; max 250 MB) to private storage. Returns `{ storageKey, fileSizeBytes, fileType }`. |
| `GET` | `/api/v1/storage/download/:productId` | Required | `buyer` | Stream purchased file as an attachment after verifying a `paid` order; records `lastDownloadedAt`. |

### Reviews (`/api/v1/reviews`)

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/reviews/featured` | Public | — | Latest 4 reviews across the marketplace. |
| `GET` | `/api/v1/reviews/product/:productId` | Public | — | Up to 50 reviews for a product. |
| `GET` | `/api/v1/reviews/mine` | Required | `buyer` | List reviews authored by the authenticated Buyer. |
| `GET` | `/api/v1/reviews/seller` | Required | `seller` | List reviews on the authenticated Seller's products. |
| `POST` | `/api/v1/reviews` | Required | `buyer` | Create review (1 per buyer/product) for a verified paid purchase; updates product rating. |
| `PATCH` | `/api/v1/reviews/:id` | Required | `buyer` | Update own review; refreshes product rating. |
| `DELETE` | `/api/v1/reviews/:id` | Required | `buyer` | Delete own review; refreshes product rating. |

### Profile, Dashboard, AI & Contact

| Method | Path | Auth | Role | Purpose |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/profile/me` | Required | Any | Fetch current user's public profile. |
| `PATCH` | `/api/v1/profile/me` | Required | Any | Update `name`, `image`, `phone`, `bio` (plus `storeName` for Sellers only). |
| `GET` | `/api/v1/dashboard/overview` | Required | Any | Role-specific metrics for `buyer` or `seller`; directs `admin` to `/api/v1/admin/overview`. |
| `POST` | `/api/v1/ai/recommendations` | Required (12 req/min) | Any | Recommend up to 6 approved products from query (Gemini + keyword fallback). |
| `POST` | `/api/v1/ai/chat` | Required (12 req/min) | Any | Conversational product discovery (up to 10 messages, Gemini + keyword fallback). |
| `POST` | `/api/v1/contact` | Public (5 req/15 min) | — | Submit contact message (stored as `auditEvent` in `marketplacerecords`). |

### Admin (`/api/v1/admin` — all require `requireAuth` + `allowRoles("admin")`)

| Method | Path | Extra Guard | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/admin/bootstrap-password/status` | — | Check if the logged-in Admin matches `ADMIN_EMAIL` and has password/Google providers. |
| `POST` | `/api/v1/admin/bootstrap-password` | 5 req/15 min, trusted Origin/Referer | Enable email/password credential login using `ADMIN_PASSWORD` (no request body allowed). |
| `GET` | `/api/v1/admin/profile` | Active Admin DB check | Fetch Admin profile. |
| `PATCH` | `/api/v1/admin/profile` | Active Admin DB check, Origin check | Update `name`, `image`, `phone`, or `bio`. |
| `GET` | `/api/v1/admin/security` | Active Admin DB check | List linked auth providers and active sessions (handles `SESSION_NOT_FRESH`). |
| `POST` | `/api/v1/admin/security/password` | Active Admin DB check, 5 req/15 min, Origin check | Change Admin password (optional `revokeOtherSessions`). |
| `POST` | `/api/v1/admin/security/sessions/revoke-others` | Active Admin DB check, 20 req/15 min, Origin check | Revoke all active sessions except the current one. |
| `POST` | `/api/v1/admin/security/sessions/:sessionId/revoke` | Active Admin DB check, 20 req/15 min, Origin check | Revoke a specific non-current session. |
| `GET` | `/api/v1/admin/overview` | — | Counts, gross revenue, 180-day monthly revenue/registrations, and category totals. |
| `GET` | `/api/v1/admin/products` | — | List up to 100 products (optional `?status=`). |
| `PATCH` | `/api/v1/admin/products/:id/moderate` | — | `approve`, `reject` (reason required), or `archive` a product. |
| `DELETE` | `/api/v1/admin/products/:id` | — | Permanently delete a product with `totalSales === 0` (`409` if sold). |
| `GET` | `/api/v1/admin/seller-applications` | — | List up to 100 seller applications. |
| `PATCH` | `/api/v1/admin/seller-applications/:id` | Transactional | `approve` (sets user `role: "seller"`, `accountStatus: "active"`, deletes Buyer sessions) or `reject` (reason required). |
| `GET` | `/api/v1/admin/users` | — | Paginated users (`?page=&limit=`, max limit `50`). |
| `PATCH` | `/api/v1/admin/users/:id/role` | Transactional | Change user role; blocks self-demotion or removing the sole active Admin; deletes target sessions. |
| `PATCH` | `/api/v1/admin/users/:id/status` | Transactional | Set `active` or `blocked`; blocks self-block or blocking the sole active Admin; deletes target sessions on block. |
| `GET` | `/api/v1/admin/orders` | — | List up to 100 orders (filter by `?status=` and `?q=` matching `orderId` or buyer email). |
| `GET` | `/api/v1/admin/payments` | — | List up to 100 payment records with Stripe references and validation details (supports `?status=manual_review`). |
| `GET` | `/api/v1/admin/reviews` | — | List up to 100 reviews. |
| `DELETE` | `/api/v1/admin/reviews/:id` | — | Delete review with required `reason` (min 5 chars), recalculate product rating, and create `auditEvent`. |

## Product and Private File Upload Workflow

1. Seller uploads a single file via `POST /api/v1/storage/upload` (`multipart/form-data`, field name `file`).
2. `multer` validates extension (`.zip`, `.pdf`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.svg`), MIME type compatibility, and size (`<= 250 MB`), then writes to `{LOCAL_STORAGE_DIR}/private/products/{sellerId}/{uuid}.{ext}`.
3. Seller submits `POST /api/v1/products` with the returned `storageKey`, `fileSizeBytes`, and `fileType`. The server verifies ownership (`storageKey` starts with `private/products/{sellerId}/`) and checks actual on-disk file size before saving the product with `status: "pending"`.
4. `storageKey` has `select: false` in Mongoose and is stripped from API responses.
5. An Admin approves the product via `PATCH /api/v1/admin/products/:id/moderate`.
6. Buyers with a `paid` order download via `GET /api/v1/storage/download/:productId`, which validates payment, resolves the safe path (preventing directory traversal), streams the file as `application/octet-stream`, and updates `lastDownloadedAt`.

## Seller Application and Admin Approval Workflow

1. A `buyer` submits `POST /api/v1/sellers/applications`. Duplicate `pending` or `approved` applications return `409`. Rejected applicants may reapply.
2. An `admin` calls `PATCH /api/v1/admin/seller-applications/:id` with `{ action: "approve" }` (or `{ action: "reject", reason }`).
3. Inside a MongoDB transaction, approval:
   - Promotes the user document (`role: "seller"`, `accountStatus: "active"`, `storeName`).
   - Marks the application `approved` and clears `rejectionReason`.
   - Deletes the user's existing Buyer sessions so they must log in again with fresh Seller privileges.

## Stripe Checkout Workflow

1. `POST /api/v1/payments/checkout` validates all product IDs are `approved`, rejects products the Buyer already owns (`409`), computes `regularSubtotal`, `discountTotal`, `subtotal`, `commission` (`10%`), and `netAmount` (`90%`) server-side via `shared/pricing.ts`, and creates a `pending` order record.
2. `createStripeCheckoutSession()` creates a Stripe Checkout Session using `idempotencyKey: "checkout:${orderId}"` and stores `stripeSessionId` on the order (`select: false`).
3. `GET /api/v1/payments/orders/:orderId/status` returns the database status and calls `syncPendingOrderWithStripe()` if still `pending`.
4. Fulfillment runs transactionally in `fulfillOrderFromStripeSession()`, verifying `mode === "payment"`, `payment_status === "paid"`, exact minor-unit amount, currency, session ID, and buyer ID. Mismatches set `paymentReviewStatus: "manual_review"` without unlocking downloads.

## Stripe Webhook Configuration

- Endpoint: `POST /api/v1/payments/stripe/webhook`
- Mounted in `app.ts` with `express.raw({ type: "application/json", limit: "2mb" })` **before** `express.json()` so Stripe signature verification succeeds.
- Handled events:
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `checkout.session.async_payment_failed`
  - `checkout.session.expired`
  - `payment_intent.payment_failed`
- Idempotency: processed event IDs are stored in `processedWebhookIds` via `$addToSet`.
- For local webhook testing with the Stripe CLI:

```powershell
stripe listen --forward-to http://localhost:4000/api/v1/payments/stripe/webhook
```

Copy the printed `whsec_...` value into `STRIPE_WEBHOOK_SECRET` in `.env`.

## Validation, Error Handling, and Security

- **Input Validation:** Request bodies, params, and query strings are validated with `zod`; `errorHandler` returns `400` with `issues` on `ZodError`.
- **Upload Limits:** `multer` limits uploads to 1 file / 250 MB and returns `413` on `LIMIT_FILE_SIZE`.
- **Security Headers & CORS:** `helmet` (`crossOriginResourcePolicy: "cross-origin"`), `x-powered-by` disabled, and explicit allowlist CORS with `credentials: true`.
- **Rate Limiting:** Applied to `/api/v1/payments/checkout` (5/min), `/api/v1/ai` (12/min), `/api/v1/contact` (5/15 min), and sensitive Admin security endpoints.
- **Origin Verification:** Admin profile/password/session mutation endpoints enforce trusted `Origin`/`Referer` checks and reject `sec-fetch-site: cross-site`.
- **Log Redaction:** `pino` redacts `authorization`, `cookie`, `set-cookie`, `password`, `token`, and `secret` fields.
- **Path Traversal Protection:** `resolveStorageKey()` rejects backslashes, null bytes, non-`private/products/` prefixes, and paths escaping `storageRoot`.

## Available npm Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `npm run dev` | `tsx watch server.ts` | Start development server with watch reload. |
| `npm run build` | `tsc -p tsconfig.json` | Compile TypeScript into `dist/`. |
| `npm run start` | `node dist/server.js` | Run compiled production server. |
| `npm run typecheck` | `tsc --noEmit -p tsconfig.json` | Type-check without emitting files. |
| `npm run seed:admin` | `tsx scripts/seed-admin.ts` | Promote existing `ADMIN_EMAIL` user to active Admin. |

## Local Development

```powershell
Copy-Item .env.example .env
# Edit .env with your MongoDB URI, BETTER_AUTH_SECRET, and optional keys
npm run dev
```

Verify health:

```powershell
Invoke-RestMethod http://localhost:4000/api/v1/health/live
Invoke-RestMethod http://localhost:4000/api/v1/health/ready
```

## Production Build and Start

```powershell
npm run typecheck
npm run build
npm run start
```

## Deploying to Render

1. Push `pixelmart-server` to GitHub and create a new **Web Service** on **Render**.
2. Set:
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm run start`
   - **Health Check Path:** `/api/v1/health/ready` (or `/api/v1/health/live`)
3. Configure **Environment Variables** in Render:
   - `NODE_ENV=production`
   - `TRUST_PROXY=true`
   - `CLIENT_ORIGIN=https://pixel-mart-client-bay.vercel.app`
   - `PUBLIC_APP_URL=https://pixel-mart-client-bay.vercel.app`
   - `PUBLIC_API_URL=https://pixelmart-server-1-cv7c.onrender.com`
   - `BETTER_AUTH_URL=https://pixelmart-server-1-cv7c.onrender.com`
   - `BETTER_AUTH_SECRET=<32+ character secret>`
   - `MONGODB_URI=<MongoDB Atlas SRV URI>`
   - `DB_NAME=pixelmart`
   - `LOG_LEVEL=info`
   - `STRIPE_SECRET_KEY=<sk_live_... or sk_test_...>` (required in production)
   - `STRIPE_WEBHOOK_SECRET=<whsec_...>` (required in production)
   - `STRIPE_CURRENCY=BDT`
   - `STORAGE_PROVIDER=local`
   - `LOCAL_STORAGE_DIR=private-storage`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GEMINI_API_KEY` (set to value or `""`)
4. In your Stripe Dashboard, point a webhook endpoint to:
   `https://pixelmart-server-1-cv7c.onrender.com/api/v1/payments/stripe/webhook`
   for the 5 handled events listed above, and copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
5. In Google Cloud Console, add the authorized redirect URI:
   `https://pixelmart-server-1-cv7c.onrender.com/api/auth/callback/google`

> **Storage limitation:** `STORAGE_PROVIDER` currently supports only `"local"`. On ephemeral hosting filesystems (such as Render's default disk), uploaded product files do not persist across restarts or redeploys unless backed by a persistent disk or migrated to object storage.

## Health Check Endpoints

- **`GET /api/v1/health/live`** — Returns `200` with `{ success: true, status: "alive", service: "pixelmart-api", timestamp }`.
- **`GET /api/v1/health/ready`** — Checks `mongoose.connection.readyState === 1`; returns `200` (`status: "ready"`) when MongoDB is connected or `503` (`status: "not_ready"`) otherwise.

## Troubleshooting

- **Process exits immediately with `Invalid server environment`:** Check the Zod error output printed to stderr. Confirm `BETTER_AUTH_SECRET` is ≥ 32 chars, `STORAGE_PROVIDER=local`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GEMINI_API_KEY` keys exist (may be `""`), and Stripe keys are provided when `NODE_ENV=production`.
- **Transactions fail on local MongoDB:** Enable a replica set on your local `mongod` instance or use MongoDB Atlas.
- **Stripe webhook returns `400 Invalid Stripe webhook signature`:** Confirm you are forwarding raw JSON to `/api/v1/payments/stripe/webhook` and that `STRIPE_WEBHOOK_SECRET` matches the exact endpoint secret.
- **CORS or `MISSING_ORIGIN` errors:** Add the exact frontend origin (scheme + host + port, no trailing slash) to `CLIENT_ORIGIN`.
- **`seed:admin` reports no existing account found:** Sign up or sign in with Google using `ADMIN_EMAIL` first, then run `npm run seed:admin`.
