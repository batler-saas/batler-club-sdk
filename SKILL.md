---
name: batler-club
description: Connect a website or online store to a Batler Club customer club (Israeli loyalty and marketing platform) - member sign-up with consent, orders that earn points, refunds, club coupons at checkout, abandoned carts, and crediting sales to the message that brought the shopper. Use when a project mentions Batler Club, BATLER_CLUB_SECRET_KEY, bc_click, a "customer club" / "מועדון לקוחות" widget, or club points and coupons on a site.
---

# Connecting a site to Batler Club

Use the official package `batler-club` (zero dependencies, server-side only). Install it with `npm install https://club.batler.co.il/sdk/batler-club.tgz` (or `npm install batler-club` once it is on npm). Reference for every endpoint: https://club.batler.co.il/llms.txt and https://club.batler.co.il/api/v1/openapi.json.

## Rules that are never broken

1. **The secret key lives only on the server.** Read it from the environment variable `BATLER_CLUB_SECRET_KEY` (the project's secrets). Never in browser code, never in a `NEXT_PUBLIC_*` / `VITE_*` variable, never in a log, never committed. The package throws if it is constructed in a browser.
2. **Report an order only after the payment provider confirmed it on the server** (its webhook or server callback), never from the browser's "thank you" page.
3. **Amounts are integers in agorot** (₪1 = 100). Use `toAgorot()` for prices in shekels. Report what was paid for the goods, without shipping.
4. **Consent is the person's own choice**: an *unticked* checkbox at checkout, and send its exact wording as the consent `text`. Never pre-tick, never send consent the person did not give.
5. **A 404 on an order means the customer is not a club member.** That is normal: catch `err.isNotMember` and show nothing.

## Steps

### 1. The widget (forms and popups) - every page, just before `</body>`

```html
<script src="https://club.batler.co.il/w.js" data-club="pk_live_..." async></script>
```

The `pk_live_` publishable key is public (it is not the secret key). Do not build a separate club sign-up form.

### 2. Remember where the visitor came from

Links in club messages carry `?bc_click=<uuid>`. On arrival, save it in a first-party cookie `bc_click` for 30 days (`clickIdFromUrl(url)` extracts and validates it). Send it as `click_id` with the order and the cart, so the sale is credited to the campaign.

### 3. Server code

```ts
import { BatlerClub } from "batler-club";
const club = new BatlerClub({ secretKey: process.env.BATLER_CLUB_SECRET_KEY! });
```

- **Checkout consent ticked** (after payment): `club.members.upsert({ email, phone, first_name, consents: [{ channel: "email", text }, { channel: "sms", text }] })`
- **Order paid**: `club.orders.record({ email, phone, amount_agorot, external_id: orderNumber, items, click_id, cart_id })` - safe to call twice for the same order (idempotency key `order-api-<external_id>` is set for you).
- **Order cancelled or fully refunded**: `club.orders.refund({ external_id: orderNumber })`
- **Coupon field at checkout** (a code your store does not know): `const c = await club.coupons.check(code)`; usable when `c.status === "issued"`; the discount is `club.coupons.discountFor(c, totalAgorot)` (`kind: "item"` = a free item, not usable online). After payment only: `club.coupons.redeem(code, { order_id: orderNumber })`.
- **Abandoned carts** (optional): when the shopper is known (signed in, or typed an email/phone), `club.carts.upsert({ cart_id, email, total_agorot, items, recovery_url, click_id })`. Same `cart_id` updates the cart; send `cart_id` with the order.
- **Points in the account page** (optional): `club.loyalty.get({ email })` returns points, tier, coupons and `portal_url`.
- **Webhooks from the club** (an endpoint in Settings → API → Webhooks, or an automation's "send to a webhook" step): read the raw body and check it before trusting it: `const event = await parseWebhook({ body: rawBody, headers: req.headers, secret: process.env.BATLER_WEBHOOK_SECRET })`; `null` means answer 400. Answer 2xx fast (the club retries anything else for about two days) and dedupe on `event.id`. `event.type` is e.g. `member.created`, `transaction.created`, `points.changed`, `coupon.redeemed`; `event.data.member` is the member as `club.members.get` returns it.

### A till or register (point of sale)

A key with the `pos:read` and `pos:write` scopes (Settings → Stores & sites → Point of sale). Full protocol: https://club.batler.co.il/docs/api/pos

- **Customer at the till**: `club.pos.identify({ card: scannedText })` (the member card's QR, `BC1:<id>`) or `{ phone }` → member and `loyalty` (points, tier, punch cards, coupons, rewards; `null` when loyalty is off).
- **Coupon, before payment**: `club.pos.redeemCoupon(code, receiptId)` - the same receipt again answers `result: "linked"`, never a second use.
- **Points for a reward**: `club.pos.redeemReward(rewardId, { card }, receiptId)` returns a coupon; use it on the receipt.
- **After payment**: `club.pos.sale({ receipt_id, member: { card }, total_agorot, lines, coupons })` - recorded once per `receipt_id` (a repeat returns `created: false`). `dry_run: true` checks without recording. A till that was offline sends its queue later with `occurred_at`.
- **Cancelled or returned receipt**: `club.pos.refund(receiptId)`.

Errors throw `BatlerClubError` with `status`, `code` and `message`. Rate limits (429) and server errors are retried with backoff automatically.

## Check after building

- View the page source (Ctrl+U) and search for `sk_live`: it must not appear anywhere.
- A test order with a club member's email appears on their member card in Batler Club, with points.
- Open the site from a link in a test campaign and order: the sale is credited to that campaign in the reports.

See `examples/` for Next.js, Express and Supabase edge functions.
