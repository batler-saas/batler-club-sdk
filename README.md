# batler-club

The official server-side client for the [Batler Club](https://club.batler.co.il) API: members and their consents, orders that earn points, refunds, club coupons, rewards and abandoned carts. No dependencies. Runs on Node 18+, Deno, Bun, Vercel, Cloudflare Workers and Supabase edge functions.

```sh
npm install https://club.batler.co.il/sdk/batler-club.tgz
```

(Once published to npm: `npm install batler-club`.)

```ts
import { BatlerClub, BatlerClubError, toAgorot } from "batler-club";

const club = new BatlerClub({ secretKey: process.env.BATLER_CLUB_SECRET_KEY! });

// after the payment provider confirmed the order, on the server
try {
  await club.orders.record({ email: order.email, amount_agorot: toAgorot(order.total), external_id: order.id, click_id: cookies.bc_click });
} catch (e) {
  if (!(e instanceof BatlerClubError && e.isNotMember)) throw e; // not a club member: normal
}
```

**Server only.** The secret key (`sk_live_…`, from the club's Settings → API) must never reach a browser; the client refuses to start in one. Keep it in your project's secrets as `BATLER_CLUB_SECRET_KEY`.

| | |
|---|---|
| `club.members.upsert / get / update / list / tags / consent` | members and their marketing consents |
| `club.orders.record / refund` | paid orders (idempotent by your order number) and refunds |
| `club.coupons.check / redeem / discountFor` | club coupons at your checkout |
| `club.loyalty.get` | a member's points, tier, coupons and rewards |
| `club.rewards.redeem` | points for a reward (returns a coupon) |
| `club.carts.upsert` | carts, for abandoned-cart reminders |
| `club.pos.identify / sale / refund / checkCoupon / redeemCoupon / redeemReward / ping` | a till or register: the POS protocol (idempotent by receipt id) |
| `verifyWebhook()` | checks a webhook sent by a club automation |
| `club.orders.list / get`, `club.coupons.list / issue`, `club.rewards.list`, `club.loyalty.tiers` | reading orders, coupons, rewards and tiers; a coupon as a gift |
| `club.lists / segments / tags / branches / forms / campaigns / automations / reviews` | the rest of the club (lists: add and remove members; reviews: reply) |
| `club.members.events` | a member's timeline |
| `club.webhooks.list / create / update / delete` | webhook endpoints (the club sends signed events to them) |
| `club.club.get()` | the club, the key's scopes and the active modules (a connection test) |
| `parseWebhook()`, `verifyWebhook()` | checks a signed webhook (an endpoint's event, or an automation's "send to a webhook" step) and returns the typed event |
| `allPages()` | every item of a paged list |
| `toAgorot()`, `clickIdFromUrl()` | helpers |

Writes carry an `Idempotency-Key`, so a retry never records anything twice. Rate limits and server errors are retried with backoff. Errors are `BatlerClubError` (`status`, `code`, `message`).

Building a site with an AI tool (Lovable, Bolt, v0, Cursor, Claude Code…)? Point it at `SKILL.md` in this package. Full API reference: https://club.batler.co.il/llms.txt

---

**בעברית:** חבילה רשמית לחיבור אתר למועדון לקוחות של Batler Club: הצטרפות עם הסכמה, הזמנות שצוברות נקודות, החזרים, קופונים, עגלות נטושות. המפתח הסודי נשמר רק בשרת. הוראות לכלי AI נמצאות בקובץ `SKILL.md`.

MIT License
