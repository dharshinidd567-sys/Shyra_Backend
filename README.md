# Jewellery Loyalty – API

Node.js · Express · TypeScript · Prisma · MySQL 8 · JWT · Zod · Argon2.

## Setup

```bash
npm install                      # also runs `prisma generate`
cp .env.example .env             # fill in DATABASE_URL (your MySQL user/password) and JWT_SECRET
npm run db:setup                 # creates the database, applies migrations, seeds a demo shop + owner
npm run create-shop -- --slug my-shop --name "My Jewellers" --default-milestones
npm run create-admin -- --shop my-shop --email owner@example.com --name "Owner" --password 'a-strong-password' --role owner
npm run dev                      # http://localhost:4000
```

* `--default-milestones` creates the 5- and 10-stamp tiers with placeholder gifts. They are ordinary rows: rename or remove them in the app. Nothing about the shop or rules is hard-coded.
* SMS: `SMS_PROVIDER=console` prints codes in the server log and returns them to the app (test mode, development only; production refuses to start with it). For real texts set `SMS_PROVIDER=msg91` + `MSG91_AUTH_KEY` + `MSG91_TEMPLATE_ID` (an approved OTP template containing `##OTP##`; India needs DLT registration), or `SMS_PROVIDER=twilio` + `TWILIO_*`. Check delivery with `npm run test-sms -- 9876543210`.
* Add staff with `create-admin --role staff`. Staff can award stamps and redeem; only owners can void purchases and change settings.

## Tests

```bash
npm test      # end-to-end checks against a throw-away MySQL database named <your db>_test (it is dropped and recreated each run)
npm run typecheck
```

The test applies the real migration SQL and exercises the HTTP API: email and SMS auth, lockout, role checks, cross-shop isolation, duplicate/concurrent stamps, single redemption, voids, settings, audit logging and the append-only ledger.

## Database

`prisma/migrations/20260101000000_init/migration.sql` is plain SQL (UUID keys, foreign keys, unique constraints, indexes, soft-delete columns). `prisma/schema.prisma` mirrors it. Tables: `users, shops, shop_admins, customers, purchases, stamp_transactions, reward_milestones, rewards, reward_redemptions, otp_verifications, audit_logs`.

Integrity rules enforced by the database itself:

| Rule | Mechanism |
|---|---|
| One purchase per confirmation | `UNIQUE (shop_id, idempotency_key)` |
| A milestone is redeemed once per customer | `UNIQUE (customer_id, milestone_id)` |
| Ledger and audit log are immutable | `BEFORE UPDATE OR DELETE` triggers |
| Balance never negative | `CHECK (stamp_balance >= 0)` |
| Shop isolation | every row carries `shop_id`; every query is scoped by the shop from the caller's verified membership |

Stamp, void and redeem run in one PostgreSQL transaction that locks the customer row (`SELECT … FOR UPDATE`), so concurrent requests serialise.

## API

Base path `/api`. Success: `{ "success": true, "data": … }`. Error: `{ "success": false, "error": { "code", "message", "details?" } }`. Auth: `Authorization: Bearer <jwt>`. Validation errors are HTTP 422.

### Auth
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `full_name, email, password (min 8)` **or** `full_name, phone`; `shop_slug?` | email: creates a customer and signs them in. phone: sends an SMS code |
| POST | `/auth/send-otp` | `phone` | same response whether or not the number exists |
| POST | `/auth/verify-otp` | `phone, code, shop_slug?` | returns the session; creates the shop card on first use |
| POST | `/auth/login` | `identifier (email), password, shop_slug?` | customers **and** shop staff use this; the server decides the role from `shop_admins` |
| GET | `/auth/me` | | current user and admin role |

SMS codes: 6 digits, 5-minute expiry, 5 attempts, single use, 60 s resend cooldown, 5 per hour per number. Passwords are Argon2id-hashed. After 5 wrong passwords an account is locked for 15 minutes, on top of the per-IP rate limit. Staff accounts are created by the owner with `npm run create-admin`; there is no staff sign-up.

### Customer (role: customer)
`GET /customers/profile` · `PATCH /customers/profile` · `GET /customers/loyalty-card` · `GET /customers/stamps` · `GET /customers/purchases` · `GET /customers/rewards`

The card returns `qr_value` (`jlq:<256-bit random token>`): no name, phone or ID inside.

### Admin (role: shop admin)
| Method | Path | Notes |
|---|---|---|
| GET | `/admin/dashboard` | totals, today's purchases/sales (shop timezone), recent customers and transactions |
| GET | `/admin/customers?q=&limit=&offset=` | search name / mobile / customer ID |
| GET | `/admin/customers/:id` | profile, balance, purchases, ledger, redemptions |
| POST | `/admin/customers/scan` | `{ qr_value }` – server verifies token **and** shop |
| POST | `/admin/stamps/award` | `{ customer_id, amount, idempotency_key, note?, allow_duplicate? }` |
| POST | `/admin/stamps/void` | owner only, `{ purchase_id, reason }` |
| GET | `/admin/transactions?status=&from=&to=` | includes issuing admin |
| GET | `/admin/rewards` | milestones with gifts (incl. hidden) |
| POST/PUT/DELETE | `/admin/milestones[/:id]` | `{ title, stamps_required, active }` |
| POST/PUT/DELETE | `/admin/rewards[/:id]` | gift: `{ milestone_id, name, description?, active }` |
| POST | `/admin/rewards/redeem` | `{ customer_id, milestone_id, reward_id }` |
| GET | `/admin/redemptions` | redemption history |
| GET/PUT | `/admin/settings` | PUT is owner only |

### Public
`GET /rewards?shop=<slug>` – shop branding and active reward catalogue. `GET /health`.

Error codes you may see: `possible_duplicate` (409), `already_redeemed` (409), `not_eligible` (409), `below_minimum` (422), `invalid_qr` (404), `rate_limited` (429), `owner_only` (403).

## Security summary
Argon2id password hashes · per-account lockout · HS256 JWT with issuer/audience/expiry, and the user is re-checked in the database on every request (disabling an account revokes access at once) · Zod validation on every input · role + shop scoping on every admin query · per-IP and per-actor rate limits · helmet · audit log for logins, stamps, voids, redemptions, reward and settings changes · QR tokens are random and verified server-side · customers cannot reach any admin route.

## Payments
Manual UPI only: staff confirm payment in their own UPI app, then award stamps. `purchases.verification_source` (`manual` | `gateway`), `payment_method` and `payment_reference` already exist, so a future gateway webhook can create verified purchases through the same `awardStamps` service without schema changes. Opening or scanning a QR never awards anything.

## Deployment (hosted MySQL + Render or Railway)

1. **Database:** create a MySQL 8 database on any host (PlanetScale, Aiven, Railway, AWS RDS, DigitalOcean...). Use a dedicated user, not root. `DATABASE_URL=mysql://USER:PASSWORD@HOST:3306/DBNAME`; set `DATABASE_SSL=true` if the host requires TLS.
2. **Migrate:** from your machine, `DATABASE_URL=… npm run db:deploy`. Then run `create-shop` and `create-admin` once.
3. **API host:** create a Web Service from this folder.
   * Build: `npm install && npm run build`   Start: `npm run db:deploy && npm start`
   * Env vars: everything in `.env.example` (`NODE_ENV=production`, `JWT_SECRET`, `DATABASE_URL`, `DATABASE_SSL=true`, `SMS_PROVIDER=msg91` + its keys, `TRUST_PROXY=1`, `DEFAULT_SHOP_SLUG`, `CORS_ORIGINS`).
   * Health check path: `/health`.
4. **Custom domain + HTTPS:** add `api.yourdomain.com` in the host's dashboard and create the DNS CNAME it shows; the platform issues the TLS certificate. Point the app's `EXPO_PUBLIC_API_URL` at `https://api.yourdomain.com/api`.
5. **Backups:** enable automatic backups; the ledger tables are the system of record.

Not covered by the automated tests (verify once in your environment): a real hosted-MySQL connection and TLS, real SMS delivery, and `prisma migrate deploy` against hosted MySQL.

> `users.google_sub` is a spare column from an earlier Google sign-in experiment and is currently unused.
