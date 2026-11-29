# ClaimIT For LPU — Cloudflare Worker Notification Service

This Cloudflare Worker replaces Firebase Cloud Functions, allowing **ClaimIT For LPU** to send automatic real-time push notifications via FCM HTTP v1 API **without upgrading Firebase to the paid Blaze plan**.

---

## 1. Features & Limits
- **100% Free**: Operates within Cloudflare Workers Free Tier limits (100,000 requests/day, 10ms CPU time, 50 subrequests per call).
- **OAuth 2.0 & Web Crypto**: Generates Google OAuth2 Access Tokens on-the-fly using Service Account JSON via Web Crypto API (RS256 JWT).
- **Firebase Auth ID Token Verification**: Validates Firebase Auth ID tokens against Google Public JWKs.
- **FCM Topic Broadcasting**: Broadcasts alerts to topic `lpu_main_campus` with 1 single FCM HTTP v1 request.
- **Trusted Database Verification**: Validates report and claim ownership directly against Realtime Database REST API.
- **Idempotency**: Prevents duplicate notification broadcasts.

---

## 2. Deployment Instructions

### Step 1: Install Wrangler CLI
```bash
cd worker
npm install -g wrangler
# or
npm install
```

### Step 2: Authenticate Wrangler
```bash
npx wrangler login
```

### Step 3: Add Secret (Firebase Service Account JSON)
1. Download a Service Account JSON file from **Firebase Console -> Project Settings -> Service accounts -> Generate new private key**.
2. Run wrangler secret upload:
```bash
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON
```
When prompted, paste the **entire contents** of your Service Account JSON file (including `{ "type": "service_account", ... }`).

### Step 4: Deploy the Worker
```bash
npx wrangler deploy
```

Once deployed, Wrangler will output your Worker URL, e.g.:
`https://claimit-notifications.<your-subdomain>.workers.dev`

---

## 3. Worker API Endpoint
- **URL**: `POST https://claimit-notifications.<your-subdomain>.workers.dev`
- **Headers**:
  - `Authorization: Bearer <firebase_auth_id_token>`
  - `Content-Type: application/json`
- **Actions**:
  - `ON_ITEM_CREATED`: `{ "action": "ON_ITEM_CREATED", "itemId": "post_xyz" }`
  - `ON_CLAIM_CREATED`: `{ "action": "ON_CLAIM_CREATED", "claimId": "claim_abc" }`
  - `ON_CLAIM_STATUS_UPDATED`: `{ "action": "ON_CLAIM_STATUS_UPDATED", "claimId": "claim_abc", "newStatus": "APPROVED" }`
