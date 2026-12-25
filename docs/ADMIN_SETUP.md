# Admin panel — backend setup

The new admin (`pages/admin.html`) works with the old backend, but these steps
turn on: saving variants, server-side login checks, photo uploads without a
per-device key, order status changes and private order loading.

## 1. Update the Apps Script project

1. Open the Products Google Sheet → Extensions → Apps Script.
2. Replace `Code.gs` with `scripts/Code.gs` from this repo.
3. Add a file (＋ → Script) named `Admin` and paste `scripts/Admin.gs`.
4. Save.

## 2. Script Properties (Project Settings ⚙ → Script Properties)

| Property | Value |
|---|---|
| `ADMIN_CLIENT_ID` | the `clientId` from `js/config.js` → `ADMIN_AUTH_CONFIG` |
| `ADMIN_EMAILS` | the admin Google emails, comma-separated (same as `allowedEmails` in `js/config.js`) |
| `IMGBB_API_KEY` | your ImgBB key (then nobody pastes it in Settings any more) |
| `ORDERS_SPREADSHEET_ID` | optional, see step 4 |

Without `ADMIN_CLIENT_ID` and `ADMIN_EMAILS` the backend refuses every admin
action (on purpose: fail closed).

## 3. Authorise and deploy

1. In the editor choose `checkAdminSettings` → Run; accept the permissions.
   The log shows what is set.
2. Deploy → **Manage deployments** → edit the existing web app →
   Version: **New version** → Deploy. (Same `/exec` URL, so `js/config.js`
   stays the same.)

## 4. Keep customer details private (recommended)

The product list is read with the public Google API key, so the Products
spreadsheet must be readable by link. Orders sit in the same spreadsheet,
which means anyone with the key and sheet ID (both visible in the website's
code) can read customer names, phones and addresses.

1. Create a new spreadsheet (not shared with anyone), add a tab named `Orders`,
   and copy the Orders tab's rows into it.
2. Put its ID (the long part of its URL) in `ORDERS_SPREADSHEET_ID`.
3. Delete the Orders tab from the public Products spreadsheet.

New orders then go to the private sheet, and the admin reads them through the
signed-in backend.

## What changed for admins

- One-hour Google login; if it expires mid-work a "sign in again" box appears
  and nothing typed is lost.
- Add/edit opens a full-screen form: multi-photo upload (compressed
  automatically), ★ main photo, category chips, stock stepper, highlights as
  tags, sizes chosen from existing products, "Save & add another", drafts.
- Products, orders and customers are paginated (10/20/50) with search and filters.
- Stock −/＋ right in the list; order status dropdown; customers built from orders.
