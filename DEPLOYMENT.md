# ProjectGenesis Accessories — Full-Stack Setup & Vercel Deployment Guide

## 1. Prerequisites
- Node.js `>= 20` (tested on `v24.15.0`)
- A **Supabase** project (PostgreSQL + Auth + Storage)
- A **Stripe** account in **Test Mode**
- A **Vercel** account linked to your GitHub repository

---

## 2. Environment Variables
Copy `.env.example` to `.env.local` for local development, and configure the exact same keys in **Vercel Project → Settings → Environment Variables**:

| Variable | Visibility | Description |
| :--- | :--- | :--- |
| `SUPABASE_URL` | Server | Your Supabase Project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Server | Supabase `anon` public API key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret (Server-only)** | Supabase `service_role` key — never expose in frontend code |
| `SUPABASE_STORAGE_BUCKET` | Server | Storage bucket for admin image uploads (default: `product-images`) |
| `STRIPE_PUBLISHABLE_KEY` | Public | Stripe test publishable key (`pk_test_...`) |
| `STRIPE_SECRET_KEY` | **Secret (Server-only)** | Stripe test secret key (`sk_test_...`) — never expose in frontend code |
| `STRIPE_WEBHOOK_SECRET` | **Secret (Server-only)** | Stripe webhook signing secret (`whsec_...`) |
| `APP_URL` | Server | Base URL (`http://localhost:3000` locally, `https://your-site.vercel.app` in production) |
| `ADMIN_EMAILS` | Server | Optional comma-separated list of admin email addresses |

---

## 3. Supabase Setup & Database Migration
1. Create a new project in [Supabase](https://supabase.com/dashboard).
2. Open **SQL Editor → New Query**, paste the full contents of [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql), and click **Run**.
   - Creates all relational tables (`profiles`, `categories`, `products`, `product_variants`, `product_images`, `inventory`, `carts`, `cart_items`, `orders`, `order_items`, `payments`), indexes, constraints, `handle_new_user()` trigger, `is_admin()` helper, RLS policies, and the public `product-images` Storage bucket.
3. In **Authentication → URL Configuration**:
   - Set **Site URL** to your production URL (`https://your-site.vercel.app`) or `http://localhost:3000` for local testing.
   - Add Redirect URLs:
     - `http://localhost:3000/#/account`
     - `http://localhost:3000/#/reset-password`
     - `https://your-site.vercel.app/#/account`
     - `https://your-site.vercel.app/#/reset-password`
4. **Seed the Catalog:**
   ```bash
   npm install
   npm run seed
   ```
5. **Create Your First Admin User:**
   - Register an account via `#/login` on the storefront (or create one in Supabase Auth).
   - Either add that email to `ADMIN_EMAILS` in `.env` / Vercel, **or** promote them in SQL Editor:
     ```sql
     update public.profiles
     set role = 'admin'
     where email = 'your-admin@example.com';
     ```

---

## 4. Stripe Test Mode & Webhook Configuration
1. Switch your Stripe Dashboard toggle to **Test mode**.
2. Copy **Publishable key (`pk_test_...`)** and **Secret key (`sk_test_...`)** from **Developers → API keys**.
3. **Production / Vercel Webhook:**
   - Go to **Developers → Webhooks → Add endpoint**.
   - Endpoint URL: `https://your-site.vercel.app/api/stripe-webhook`
   - Select events:
     - `checkout.session.completed`
     - `checkout.session.expired`
     - `payment_intent.payment_failed`
     - `charge.refunded`
   - Copy the **Signing secret (`whsec_...`)** into `STRIPE_WEBHOOK_SECRET`.
4. **Local Webhook Forwarding (Optional with Stripe CLI):**
   ```bash
   stripe listen --forward-to http://localhost:3000/api/stripe-webhook
   ```

---

## 5. Local Development & Automated Testing
- **Run Automated Tests:**
  ```bash
  npm test
  ```
- **Run Full-Stack App Locally:**
  ```bash
  npm run dev
  ```
  Opens storefront + `/api/*` serverless handlers at `http://localhost:3000`.

---

## 6. Vercel Deployment
1. Push the repository (including `package.json`, `vercel.json`, `index.html`, `assets/`, `api/`, `lib/`, `supabase/`) to GitHub.
2. In **Vercel → Project Settings**:
   - **Framework Preset:** `Other`
   - **Build Command:** *(empty)*
   - **Output Directory:** *(empty / `.`)*
   - Add all Environment Variables from Section 2.
3. Deploy — Vercel automatically serves `index.html` and `/assets/*` via CDN and deploys every file in `api/*.js` as Node.js Serverless Functions.
4. Verify deployment health at `https://your-site.vercel.app/api/health`.
