/** Shapes of the Batler Club API v1 (amounts are integers in agorot; times are ISO-8601 UTC). */

export type Channel = "email" | "sms" | "whatsapp";

export interface MemberFields {
  /** Mobile phone, any Israeli format or E.164 */
  phone?: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  /** YYYY-MM-DD */
  birth_date?: string;
  anniversary_date?: string;
  city?: string;
  gender?: "female" | "male" | "other";
  address?: string;
  locale?: "he" | "en";
  /** Custom fields by key (keys: lowercase letters, digits, _) */
  custom?: Record<string, string | number | boolean | string[] | null>;
}

export interface MemberInput extends MemberFields {
  /** Marketing consents the person gave you, with the exact wording they agreed to. */
  consents?: Array<{ channel: Channel; text?: string; status?: "granted" }>;
  /** Tag names to add (created if missing) */
  tags?: string[];
}
export type MemberUpdate = MemberFields;

export interface Member {
  id: string; phone: string | null; email: string | null; first_name: string | null; last_name: string | null;
  birth_date: string | null; anniversary_date: string | null; city: string | null; gender: string | null; locale: string;
  status: "active" | "pending" | "blocked" | "deleted"; source: string; joined_at: string; updated_at: string;
  custom: Record<string, unknown>; tags: string[];
  consents: { email: boolean; sms: boolean; whatsapp: boolean };
  transactions: { count: number; total_agorot: number; last_at: string | null };
}
export interface MemberResult extends Member { result: "created" | "updated" }
export interface MemberList { data: Member[]; next_cursor: string | null }
export interface MemberQuery { updated_since?: string; tag?: string; email?: string; phone?: string; limit?: number; cursor?: string }

export interface ConsentInput { channel: Channel; status: "granted" | "revoked"; text?: string }

/** Who: one of these. */
export interface MemberRef { member_id?: string; phone?: string; email?: string }

export interface OrderItem {
  name: string; quantity: number; price_agorot: number;
  /** Your product id: reviews of the product are matched by it */
  product_id?: string; sku?: string;
}
export interface OrderInput extends MemberRef {
  /** What was paid for the goods, in agorot, without shipping */
  amount_agorot: number;
  /** Your order number; unique per club and source */
  external_id?: string;
  reference?: string; branch_id?: string; occurred_at?: string;
  items?: OrderItem[];
  source?: "api" | "shopify" | "woocommerce";
  /** The bc_click value the shopper arrived with */
  click_id?: string;
  /** The cart_id you sent with carts.upsert */
  cart_id?: string;
}
export interface RefundInput { transaction_id?: string; external_id?: string; source?: "api" | "shopify" | "woocommerce"; reason?: string }
export interface Transaction {
  id: string; member_id: string | null; amount_agorot: number; source: string; external_id: string | null; reference: string | null;
  occurred_at: string; status: string; points_earned?: number | null; points_available_at?: string | null;
}

export interface Coupon {
  code: string; title: string;
  /** amount: value agorot off; percent: value % off; item: a free item */
  kind: "amount" | "percent" | "item";
  value: number; status: "issued" | "redeemed" | "expired" | "void"; expires_at: string; redeemed_at: string | null; member_id: string | null;
}
export interface LoyaltyView {
  member_id: string; first_name: string | null;
  points: { available: number; pending: number; expiring: { points: number; by: string } | null };
  tier: { id: string; name: string; perks: string | null } | null;
  next_tier: { name: string; remaining: number; basis: "points" | "spend" } | null;
  coupons: Coupon[];
  rewards: Array<{ id: string; name: string; description: string | null; kind: string; value: number; points_cost: number | null; affordable: boolean; locked: boolean }>;
  /** The member area, for a "my points" link */
  portal_url: string;
}
export interface RewardRedeemResult { coupon: Coupon; points: { available: number; pending: number } }

export interface CartItem { name: string; quantity: number; price_agorot: number; product_id?: string; sku?: string; url?: string; image_url?: string }
export interface CartInput extends MemberRef {
  /** Your cart's id: the same id updates the same cart */
  cart_id: string;
  click_id?: string;
  total_agorot: number;
  currency?: string;
  /** An empty list closes the cart */
  items: CartItem[];
  /** https link that brings the shopper back to this cart, restored */
  recovery_url?: string;
  source?: "api" | "woocommerce";
}
export interface CartResult { id: string; cart_id: string; status: "open" | "abandoned" | "converted" | "closed"; member_id: string | null }

// ---------------------------------------------------------------------------
// POS protocol (a till or register): /pos/*
// ---------------------------------------------------------------------------
/** Who is at the till: the member card's QR text as scanned (BC1:<member id>), a phone, or a member id. */
export interface PosMemberRef { card?: string; phone?: string; member_id?: string }
export interface PosIdentifyResult {
  member: { id: string; first_name: string | null; last_name: string | null; phone: string | null; status: "active" | "pending" | "blocked"; joined_at: string; card: string };
  /** null when the club has no active loyalty program */
  loyalty: {
    points: { available: number; pending: number; expiring: { points: number; by: string } | null };
    tier: { name: string; perks: string | null } | null;
    punch_cards: Array<{ name: string; count: number; required: number; reward: string }>;
    coupons: Coupon[];
    rewards: Array<{ id: string; name: string; kind: string; value: number; points_cost: number | null; affordable: boolean; locked: boolean }>;
  } | null;
}
export interface PosSaleLine { name: string; quantity: number; unit_agorot: number; sku?: string; product_id?: string }
export interface PosSaleInput {
  /** The till's receipt id, unique for the business: the same receipt is recorded once */
  receipt_id: string;
  member: PosMemberRef;
  /** What the customer paid, after every discount */
  total_agorot: number;
  subtotal_agorot?: number; discount_agorot?: number;
  lines?: PosSaleLine[];
  /** Club coupon codes used on this sale */
  coupons?: string[];
  branch_id?: string; occurred_at?: string;
  /** Check only: nothing is recorded */
  dry_run?: boolean;
}
export type PosCouponOutcome = "redeemed" | "linked" | "not_found" | "redeemed_elsewhere" | "expired" | "void";
export interface PosSaleResult {
  receipt_id: string; created: boolean; dry_run: boolean; transaction: Transaction | null; member_id: string;
  points_earned: number | null; points_available_at: string | null;
  coupons: Array<{ code: string; result: PosCouponOutcome; title: string | null; kind: Coupon["kind"] | null; value: number | null }>;
  balance: { available: number; pending: number } | null;
}
export interface PosCouponResult extends Coupon { result: "redeemed" | "linked" }
export interface PosPing { ok: boolean; club: string | null; scopes: string[]; loyalty: boolean }

// ---------------------------------------------------------------------------
// The rest of the club (API 1.2): read endpoints and a few writes
// ---------------------------------------------------------------------------
/** A page of results. Pass next_cursor as cursor for the next page (null: no more). */
export interface Page<T> { data: T[]; next_cursor: string | null }
export interface PageQuery { limit?: number; cursor?: string }

export interface Club {
  id: string; name: string; slug: string; timezone: string; locale: string;
  /** What this key may do */
  scopes: string[];
  /** Modules active for the club: loyalty, commerce, reviews, … */
  modules: Record<string, boolean>;
  portal_url: string;
}
export interface CouponItem extends Coupon { id: string; reason: string; reward_id: string | null; created_at: string }
export interface CouponQuery extends PageQuery { member_id?: string; status?: Coupon["status"]; created_since?: string }
export interface IssueCouponInput extends MemberRef { reward_id: string }
export interface Reward {
  id: string; name: string; description: string | null; kind: "amount" | "percent" | "item"; value: number;
  /** null: not for points (given by automations, games or by hand) */
  points_cost: number | null; min_tier_id: string | null; valid_days: number; is_active: boolean; created_at: string;
}
export interface Tier { id: string; name: string; threshold: number; basis: "points" | "spend"; multiplier: number; perks: string | null; members: number }
export interface Segment { id: string; name: string; description: string | null; preset_key: string | null; member_count: number | null; counted_at: string | null; created_at: string }
export interface List { id: string; name: string; description: string | null; member_count: number; created_at: string }
export interface Tag { id: string; name: string; color: string | null; member_count: number; created_at: string }
export interface Branch { id: string; name: string; address: string | null; city: string | null; is_active: boolean }
export interface Form { id: string; name: string; kind: string; status: string; submissions: number; created_at: string; updated_at: string }
export interface CampaignStats {
  total: number; sent: number; delivered: number; opened: number; clicked: number; failed: number; bounced: number; skipped: number; unsubscribed: number;
  /** Orders credited to the campaign, and their total */
  orders: number; revenue_agorot: number;
}
export interface Campaign {
  id: string; name: string; channel: string; status: string; scheduled_at: string | null; started_at: string | null; finished_at: string | null;
  created_at: string; stats: CampaignStats | null;
}
export interface Automation {
  id: string; name: string; status: string; trigger: string; template_key: string | null; activated_at: string | null; created_at: string; updated_at: string;
  /** For an automation started by a webhook: POST { phone | email, data } here to start it */
  webhook_url: string | null;
}
export interface Review {
  id: string; rating: number; body: string | null; author_name: string | null; verified: boolean; status: "pending" | "published" | "rejected";
  member_id: string | null; product: { id: string; name: string; external_id: string } | null;
  reply: string | null; replied_at: string | null; published_at: string | null; created_at: string;
}
export interface ReviewQuery extends PageQuery { rating?: number; product_id?: string; created_since?: string }
export interface Cart {
  id: string; cart_id: string; source: string; status: CartResult["status"]; member_id: string | null; total_agorot: number; currency: string;
  items_count: number; items: Array<Record<string, unknown>>; recovery_url: string | null; last_activity_at: string;
  abandoned_at: string | null; converted_at: string | null; transaction_id: string | null;
}
export interface CartQuery extends PageQuery { status?: CartResult["status"]; member_id?: string; updated_since?: string }
export interface Order {
  id: string; member_id: string | null; amount_agorot: number; source: string; external_id: string | null; reference: string | null;
  status: "completed" | "voided" | "refunded"; branch_id: string | null; occurred_at: string; created_at: string;
  refunded_at: string | null; refund_reason: string | null; subtotal_agorot: number | null; discount_agorot: number;
  items: Array<Record<string, unknown>>; points_earned: number;
  attribution: { campaign_id: string | null; automation_id: string | null; channel: string | null } | null;
}
export interface OrderQuery extends PageQuery { member_id?: string; status?: Order["status"]; source?: "pos" | "api" | "shopify" | "woocommerce"; external_id?: string; created_since?: string }
export interface MemberEvent { id: string; type: string; occurred_at: string; branch_id: string | null; data: Record<string, unknown> }
export interface MemberEventQuery extends PageQuery { type?: string; since?: string }

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------
export type WebhookEventType =
  | "member.created" | "member.updated" | "member.subscribed" | "member.unsubscribed" | "member.tag_added" | "member.tag_removed"
  | "transaction.created" | "transaction.refunded" | "cart.abandoned"
  | "points.changed" | "tier.changed" | "coupon.issued" | "coupon.redeemed" | "reward.redeemed" | "referral.qualified"
  | "review.created" | "review.published" | "form.submitted" | "game.won";

export interface WebhookEndpoint {
  id: string; url: string; description: string | null; events: WebhookEventType[]; status: "active" | "disabled";
  disabled_reason: "manual" | "failing" | null;
  /** Last four characters of the signing secret */
  secret_hint: string | null; last_success_at: string | null; last_failure_at: string | null; created_at: string;
}
export interface WebhookEndpointCreated extends WebhookEndpoint {
  /** Returned once, when the endpoint is created (null when the url was already registered) */
  secret: string | null; result: "created" | "updated";
}
export interface WebhookEndpointInput { url: string; events: WebhookEventType[]; description?: string }
export interface WebhookEndpointUpdate { events?: WebhookEventType[]; description?: string; enabled?: boolean }

interface Envelope<T extends string, D> {
  /** The event's id: the same at every endpoint and on every retry (dedupe on it) */
  id: string; type: T; created_at: string; api_version: string;
  /** true for "Send a test" from the settings screen */
  test: boolean; data: D;
}
/** member is null only when the member was erased (right to be forgotten) after the event. */
type WithMember<D = object> = { member: Member | null } & D;
type CouponData = { coupon: (Pick<Coupon, "code" | "title" | "kind" | "value" | "status" | "expires_at" | "redeemed_at"> & { id: string }) | null; coupon_id?: string; title?: string };

/** A webhook delivery's body, by type. */
export type WebhookEvent =
  | Envelope<"member.created", WithMember<{ source?: string }>>
  | Envelope<"member.updated", WithMember<{ source?: string }>>
  | Envelope<"member.subscribed", WithMember<{ channel: Channel; source?: string }>>
  | Envelope<"member.unsubscribed", WithMember<{ channel: Channel; source?: string }>>
  | Envelope<"member.tag_added", WithMember<{ tag: string; tag_id: string }>>
  | Envelope<"member.tag_removed", WithMember<{ tag: string; tag_id: string }>>
  | Envelope<"transaction.created", { member: Member | null; transaction: Order | null }>
  | Envelope<"transaction.refunded", { member: Member | null; transaction: Order | null }>
  | Envelope<"cart.abandoned", WithMember<{ cart: Pick<Cart, "id" | "cart_id" | "source" | "total_agorot" | "currency" | "items" | "recovery_url"> | null }>>
  | Envelope<"points.changed", WithMember<{ delta: number; kind: string; transaction_id: string | null; coupon_id: string | null; note: string | null;
      available_at: string; balance: { available: number; pending: number } | null }>>
  | Envelope<"tier.changed", WithMember<{ from: string | null; to: string | null; tier_id: string | null; direction: "up" | "down" }>>
  | Envelope<"coupon.issued", WithMember<CouponData & { reason?: string }>>
  | Envelope<"coupon.redeemed", WithMember<CouponData & { channel?: string }>>
  | Envelope<"reward.redeemed", WithMember<CouponData & { reward_id: string; points: number | null }>>
  | Envelope<"referral.qualified", WithMember<{ referral_id: string; side: "referrer" | "referred"; points: number; coupon_id: string | null;
      coupon_code: string | null; coupon_title: string | null; friend_id?: string; referrer_id?: string }>>
  | Envelope<"review.created", { member: Member | null; review: Review | null }>
  | Envelope<"review.published", { member: Member | null; review: Review | null }>
  | Envelope<"form.submitted", WithMember<{ form_id: string | null; form_name?: string; source?: string }>>
  | Envelope<"game.won", WithMember<{ game_id: string; game_name: string; play_id: string; prize_id: string; prize_kind: string; prize_label: string }>>
  | Envelope<"webhook.test", { message: string; endpoint_id: string; member: null }>;
