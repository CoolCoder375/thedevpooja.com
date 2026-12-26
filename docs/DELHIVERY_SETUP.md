# Delhivery shipping — setup

Orders placed on the website are booked with Delhivery automatically by the
Google Apps Script backend. The customer sees the AWB and a tracking link; the
Orders sheet gets `AWB`, `Shipping Status`, `Shipping Note`, `Tracking Link` and
`Verified Total` columns (L–P).

The Delhivery API token never goes into the website code (GitHub Pages is
public). It lives only in Apps Script → Script Properties.

## 1. Update the Apps Script project

1. Open the Google Sheet → Extensions → Apps Script.
2. Replace the contents of `Code.gs` with `scripts/Code.gs` from this repo.
3. Add a new file (＋ → Script) named `Delhivery`, paste `scripts/Delhivery.gs`.
4. Also add `Admin` with `scripts/Admin.gs` (Code.gs needs it) and set the
   admin Script Properties from `docs/ADMIN_SETUP.md` in the same sitting.
5. Save.

## 2. Script Properties (Project Settings ⚙ → Script Properties)

| Property | Value |
|---|---|
| `DELHIVERY_TOKEN` | API token from Delhivery One → Settings → API Setup (staging token first) |
| `DELHIVERY_PICKUP` | Pickup location name, **exactly** as registered in Delhivery |
| `DELHIVERY_ENV` | `staging` while testing, then `production` |
| `DELHIVERY_SELLER` | optional, default `The DevPooja` |
| `DEFAULT_WEIGHT_G` | optional, default `500` (grams per parcel) |
| `BOX_CM` | optional, default `20x15x10` |
| `AUTO_SHIP_COD` | optional, default `true`; `false` = COD orders wait for manual booking |
| `OWNER_EMAIL` | optional, gets an email for every new order (replaces the WhatsApp message) |

## 3. Authorise and deploy

1. In the editor pick `checkDelhiverySettings` → Run once (result in the Execution log); accept the permissions
   (external requests, email, spreadsheet).
2. Deploy → **Manage deployments** → edit the existing web app → Version: **New version** → Deploy.
   (Editing keeps the same `/exec` URL, so `js/config.js` doesn't change.)
3. Reload the Sheet: a **DevPooja** menu appears with
   - *Check Delhivery settings* — shows the config and tests pincode 411001
   - *Ship selected order to Delhivery* — books the selected Orders row (COD
     orders when `AUTO_SHIP_COD` is `false`, or a retry after a failure)

## 4. Test on staging, then go live

1. With `DELHIVERY_ENV=staging`, place a test order on the site → the success
   screen shows an AWB, and the Orders row shows `Booked (staging)`.
2. Switch `DELHIVERY_ENV` to `production` and `DELHIVERY_TOKEN` to the live token.

## Notes

- The COD amount is computed from the Products sheet prices, not from what the
  browser sends.
- If Delhivery fails, the order is still saved; the row shows `Failed` with the
  reason, and it can be retried from the DevPooja menu.
- If the backend can't be reached at all, the checkout falls back to the old
  WhatsApp message so the order isn't lost.
- Pickups: Delhivery picks up per your account's pickup schedule; create a
  pickup request in Delhivery One if your account needs one per day.
