/**
 * batler-club: the official server-side client for the Batler Club API.
 *
 *   import { BatlerClub } from "batler-club";
 *   const club = new BatlerClub({ secretKey: process.env.BATLER_CLUB_SECRET_KEY! });
 *   await club.orders.record({ email, amount_agorot: 18990, external_id: "1042", click_id });
 *
 * Server only: the secret key must never reach a browser. No dependencies; runs on Node 18+, Deno,
 * Bun, Cloudflare Workers, Vercel and Supabase edge functions (anything with fetch and Web Crypto).
 */
import type * as T from "./types";
export type * from "./types";

export const DEFAULT_BASE_URL = "https://club.batler.co.il/api/v1";
/** The query parameter (and the cookie name we suggest) that marks a visitor who came from a club message. */
export const CLICK_PARAM = "bc_click";
const VERSION = "0.2.0";

export interface BatlerClubOptions {
  /** The secret key (sk_live_…) from the club's Settings → API, or "A site built with AI". */
  secretKey: string;
  /** Defaults to https://club.batler.co.il/api/v1 */
  baseUrl?: string;
  /** Per request, in milliseconds. Default 15000. */
  timeoutMs?: number;
  /** Retries after a rate limit, a network error or a server error. Default 3. */
  maxRetries?: number;
  /** A fetch to use instead of the global one (tests, proxies). */
  fetch?: typeof fetch;
}

/** An error the API answered with (or a network failure, status 0). */
export class BatlerClubError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "BatlerClubError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
  /** The customer is not a club member (an order of a non-member): normal, nothing to show. */
  get isNotMember(): boolean { return this.status === 404; }
}

interface RequestOptions { idempotencyKey?: string }

const uuid = (): string => globalThis.crypto.randomUUID();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class BatlerClub {
  readonly members: Members;
  readonly orders: Orders;
  readonly loyalty: Loyalty;
  readonly coupons: Coupons;
  readonly rewards: Rewards;
  readonly carts: Carts;
  /** For a till or register (a key with the pos:read and pos:write scopes) */
  readonly pos: Pos;
  readonly club: ClubInfo;
  readonly lists: Lists;
  readonly segments: Segments;
  readonly tags: Tags;
  readonly branches: Branches;
  readonly forms: Forms;
  readonly campaigns: Campaigns;
  readonly automations: Automations;
  readonly reviews: Reviews;
  readonly webhooks: Webhooks;
  #key: string;
  #base: string;
  #timeout: number;
  #retries: number;
  #fetch: typeof fetch;

  constructor(opts: BatlerClubOptions) {
    if (!opts?.secretKey || typeof opts.secretKey !== "string") throw new Error("batler-club: secretKey is required (from the club's Settings → API)");
    // a secret key in a page is readable by anyone: refuse to run there
    if (typeof window !== "undefined" && typeof document !== "undefined") {
      throw new Error("batler-club runs on the server only. Never put the secret key in browser code.");
    }
    this.#key = opts.secretKey.trim();
    this.#base = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    if (!/^https:\/\//.test(this.#base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(this.#base + "/")) throw new Error("batler-club: baseUrl must be https");
    this.#timeout = opts.timeoutMs ?? 15_000;
    this.#retries = Math.max(0, Math.min(opts.maxRetries ?? 3, 6));
    this.#fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.members = new Members(this);
    this.orders = new Orders(this);
    this.loyalty = new Loyalty(this);
    this.coupons = new Coupons(this);
    this.rewards = new Rewards(this);
    this.carts = new Carts(this);
    this.pos = new Pos(this);
    this.club = new ClubInfo(this);
    this.lists = new Lists(this);
    this.segments = new Segments(this);
    this.tags = new Tags(this);
    this.branches = new Branches(this);
    this.forms = new Forms(this);
    this.campaigns = new Campaigns(this);
    this.automations = new Automations(this);
    this.reviews = new Reviews(this);
    this.webhooks = new Webhooks(this);
  }

  /**
   * One API call. Writes carry an Idempotency-Key (given, or made once per call), so a retry after a
   * timeout never records anything twice. Retries: 429 (after Retry-After), 5xx and network errors.
   */
  async request<R>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, opts: RequestOptions = {}): Promise<R> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.#key}`, accept: "application/json", "user-agent": `batler-club-js/${VERSION}`,
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method === "POST" || method === "PATCH") headers["idempotency-key"] = opts.idempotencyKey ?? uuid();
    let attempt = 0;
    for (;;) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.#timeout);
      let res: Response;
      try {
        res = await this.#fetch(this.#base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
      } catch (e) {
        clearTimeout(timer);
        if (attempt++ < this.#retries) { await sleep(backoff(attempt)); continue; }
        throw new BatlerClubError(0, "network_error", `Could not reach Batler Club: ${(e as Error).message}`);
      }
      clearTimeout(timer);
      if (res.ok) return (res.status === 204 ? null : await res.json()) as R;
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt++ < this.#retries) {
        const after = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : backoff(attempt));
        continue;
      }
      const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: unknown } } | null;
      throw new BatlerClubError(res.status, data?.error?.code ?? `http_${res.status}`, data?.error?.message ?? res.statusText, data?.error?.details);
    }
  }
}

const backoff = (attempt: number) => Math.min(8000, 400 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 200);
const enc = encodeURIComponent;
type Q = Record<string, string | number | undefined>;
const qs = (q: Q) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

class Members {
  constructor(private c: BatlerClub) {}
  /** Create a member, or update the one with this phone or email. Consents are the ones the person gave you. */
  upsert(input: T.MemberInput, opts?: RequestOptions) { return this.c.request<T.MemberResult>("POST", "/members", input, opts); }
  get(id: string) { return this.c.request<T.Member>("GET", `/members/${enc(id)}`); }
  update(id: string, input: T.MemberUpdate) { return this.c.request<T.Member>("PATCH", `/members/${enc(id)}`, input); }
  list(query: T.MemberQuery = {}) { return this.c.request<T.MemberList>("GET", `/members${qs(query as Record<string, string | number | undefined>)}`); }
  tags(id: string, change: { add?: string[]; remove?: string[] }, opts?: RequestOptions) {
    return this.c.request<T.Member>("POST", `/members/${enc(id)}/tags`, { add: change.add ?? [], remove: change.remove ?? [] }, opts);
  }
  /** Record a consent the member gave, or an opt-out ("revoked"). */
  consent(id: string, input: T.ConsentInput, opts?: RequestOptions) { return this.c.request<T.Member>("POST", `/members/${enc(id)}/consents`, input, opts); }
  /** The member's timeline, newest first. */
  events(id: string, query: T.MemberEventQuery = {}) { return this.c.request<T.Page<T.MemberEvent>>("GET", `/members/${enc(id)}/events${qs(query as Q)}`); }
}

class Orders {
  constructor(private c: BatlerClub) {}
  /**
   * Report a paid order (after the payment provider confirmed it, on the server). Earns points and
   * credits the message the shopper came from (click_id). Throws BatlerClubError with isNotMember
   * when the customer is not a club member: that is normal, show nothing.
   * The default Idempotency-Key is "order-<external_id>", so reporting the same order twice is safe.
   */
  record(input: T.OrderInput, opts?: RequestOptions) {
    const key = opts?.idempotencyKey ?? (input.external_id ? `order-${input.source ?? "api"}-${input.external_id}` : undefined);
    return this.c.request<T.Transaction>("POST", "/transactions", input, { idempotencyKey: key });
  }
  /** The order was cancelled or fully refunded: its points and punches are taken back. */
  refund(input: T.RefundInput, opts?: RequestOptions) {
    const key = opts?.idempotencyKey ?? (input.external_id ? `refund-${input.source ?? "api"}-${input.external_id}` : input.transaction_id ? `refund-${input.transaction_id}` : undefined);
    return this.c.request<T.Transaction>("POST", "/transactions/refund", input, { idempotencyKey: key });
  }
  /** Orders, newest first (needs transactions:read). */
  list(query: T.OrderQuery = {}) { return this.c.request<T.Page<T.Order>>("GET", `/transactions${qs(query as Q)}`); }
  get(id: string) { return this.c.request<T.Order>("GET", `/transactions/${enc(id)}`); }
}

class Loyalty {
  constructor(private c: BatlerClub) {}
  /** A member's points, tier, coupons and the rewards they can take (by id, phone or email). */
  get(ref: T.MemberRef) { return this.c.request<T.LoyaltyView>("GET", `/loyalty${qs(ref as Record<string, string | undefined>)}`); }
  /** The club's tiers, lowest first. */
  tiers() { return this.c.request<T.Page<T.Tier>>("GET", "/tiers"); }
}

class Coupons {
  constructor(private c: BatlerClub) {}
  /** Check a code without using it. Usable when status is "issued". */
  check(code: string) { return this.c.request<T.Coupon>("GET", `/coupons/${enc(code.trim())}`); }
  /** Use a coupon, once. Call only after the order is paid. */
  redeem(code: string, input: { order_id?: string } = {}, opts?: RequestOptions) {
    const key = opts?.idempotencyKey ?? (input.order_id ? `coupon-${code.trim().toUpperCase()}-${input.order_id}` : undefined);
    return this.c.request<T.Coupon>("POST", `/coupons/${enc(code.trim())}/redeem`, input, { idempotencyKey: key });
  }
  /** Coupons, newest first. */
  list(query: T.CouponQuery = {}) { return this.c.request<T.Page<T.CouponItem>>("GET", `/coupons${qs(query as Q)}`); }
  /** Give a member a coupon made from a reward, without spending points. */
  issue(input: T.IssueCouponInput, opts?: RequestOptions) { return this.c.request<T.CouponItem>("POST", "/coupons", input, opts); }
  /** What a coupon takes off a total, in agorot (an "item" coupon is a free item: 0 off the price). */
  discountFor(coupon: Pick<T.Coupon, "kind" | "value" | "status">, totalAgorot: number): number {
    if (coupon.status !== "issued" || totalAgorot <= 0) return 0;
    if (coupon.kind === "amount") return Math.min(coupon.value, totalAgorot);
    if (coupon.kind === "percent") return Math.round((totalAgorot * Math.min(100, coupon.value)) / 100);
    return 0;
  }
}

class Rewards {
  constructor(private c: BatlerClub) {}
  /** Exchange the member's points for a reward; returns a single-use coupon. */
  redeem(rewardId: string, ref: T.MemberRef, opts?: RequestOptions) {
    return this.c.request<T.RewardRedeemResult>("POST", `/rewards/${enc(rewardId)}/redeem`, ref, opts);
  }
  list(query: T.PageQuery & { active?: "true" | "false" } = {}) { return this.c.request<T.Page<T.Reward>>("GET", `/rewards${qs(query as Q)}`); }
}

class Carts {
  constructor(private c: BatlerClub) {}
  /** Send the shopper's cart (same cart_id = the same cart). An empty items list closes it. */
  upsert(input: T.CartInput, opts?: RequestOptions) { return this.c.request<T.CartResult>("POST", "/carts", input, opts); }
  /** Carts, newest first (needs carts:read). */
  list(query: T.CartQuery = {}) { return this.c.request<T.Page<T.Cart>>("GET", `/carts${qs(query as Q)}`); }
}

class ClubInfo {
  constructor(private c: BatlerClub) {}
  /** The club, this key's scopes and the active modules: a good connection test. */
  get() { return this.c.request<T.Club>("GET", "/club"); }
}

class Lists {
  constructor(private c: BatlerClub) {}
  list(query: T.PageQuery = {}) { return this.c.request<T.Page<T.List>>("GET", `/lists${qs(query as Q)}`); }
  members(listId: string, query: T.PageQuery = {}) { return this.c.request<T.Page<T.Member>>("GET", `/lists/${enc(listId)}/members${qs(query as Q)}`); }
  /** Add a member (by id, phone or email); can start a "joined a list" automation. */
  add(listId: string, ref: T.MemberRef, opts?: RequestOptions) { return this.c.request<T.Member>("POST", `/lists/${enc(listId)}/members`, ref, opts); }
  remove(listId: string, memberId: string) { return this.c.request<T.Member>("DELETE", `/lists/${enc(listId)}/members/${enc(memberId)}`); }
}

class Segments {
  constructor(private c: BatlerClub) {}
  list(query: T.PageQuery = {}) { return this.c.request<T.Page<T.Segment>>("GET", `/segments${qs(query as Q)}`); }
  /** Members who match the segment now. */
  members(segmentId: string, query: T.PageQuery = {}) { return this.c.request<T.Page<T.Member>>("GET", `/segments/${enc(segmentId)}/members${qs(query as Q)}`); }
}

class Tags {
  constructor(private c: BatlerClub) {}
  list(query: T.PageQuery = {}) { return this.c.request<T.Page<T.Tag>>("GET", `/tags${qs(query as Q)}`); }
}

class Branches {
  constructor(private c: BatlerClub) {}
  list(query: T.PageQuery = {}) { return this.c.request<T.Page<T.Branch>>("GET", `/branches${qs(query as Q)}`); }
}

class Forms {
  constructor(private c: BatlerClub) {}
  list(query: T.PageQuery = {}) { return this.c.request<T.Page<T.Form>>("GET", `/forms${qs(query as Q)}`); }
}

class Campaigns {
  constructor(private c: BatlerClub) {}
  /** Campaigns and their numbers (sending is done in the app only). */
  list(query: T.PageQuery & { status?: string } = {}) { return this.c.request<T.Page<T.Campaign>>("GET", `/campaigns${qs(query as Q)}`); }
  /** One campaign with its numbers counted now. */
  get(id: string) { return this.c.request<T.Campaign>("GET", `/campaigns/${enc(id)}`); }
}

class Automations {
  constructor(private c: BatlerClub) {}
  list(query: T.PageQuery & { status?: "draft" | "active" | "paused" } = {}) { return this.c.request<T.Page<T.Automation>>("GET", `/automations${qs(query as Q)}`); }
}

class Reviews {
  constructor(private c: BatlerClub) {}
  /** Published reviews, newest first. */
  list(query: T.ReviewQuery = {}) { return this.c.request<T.Page<T.Review>>("GET", `/reviews${qs(query as Q)}`); }
  /** Reply in public; an empty reply removes it. */
  reply(id: string, reply: string, opts?: RequestOptions) { return this.c.request<T.Review>("POST", `/reviews/${enc(id)}/reply`, { reply }, opts); }
}

class Webhooks {
  constructor(private c: BatlerClub) {}
  list() { return this.c.request<T.Page<T.WebhookEndpoint>>("GET", "/webhooks"); }
  /** Register an endpoint. Keep `secret` from the answer: it is returned only once. The same url again updates its events. */
  create(input: T.WebhookEndpointInput) { return this.c.request<T.WebhookEndpointCreated>("POST", "/webhooks", input); }
  get(id: string) { return this.c.request<T.WebhookEndpoint>("GET", `/webhooks/${enc(id)}`); }
  update(id: string, input: T.WebhookEndpointUpdate) { return this.c.request<T.WebhookEndpoint>("PATCH", `/webhooks/${enc(id)}`, input); }
  delete(id: string) { return this.c.request<{ id: string; deleted: true }>("DELETE", `/webhooks/${enc(id)}`); }
}

/**
 * Every item of a paged list, page after page:
 *   for await (const order of allPages((cursor) => club.orders.list({ cursor, limit: 100 }))) { … }
 */
export async function* allPages<I>(fetchPage: (cursor: string | undefined) => Promise<T.Page<I>>): AsyncGenerator<I> {
  let cursor: string | undefined;
  for (let i = 0; i < 100_000; i++) {
    const page = await fetchPage(cursor);
    for (const item of page.data) yield item;
    if (!page.next_cursor) return;
    cursor = page.next_cursor;
  }
}

class Pos {
  constructor(private c: BatlerClub) {}
  /** Check the key (for the till's setup screen). */
  ping() { return this.c.request<T.PosPing>("GET", "/pos/ping"); }
  /** Who is at the till, with points, tier, punch cards, coupons and rewards. */
  identify(ref: T.PosMemberRef) { return this.c.request<T.PosIdentifyResult>("POST", "/pos/identify", ref); }
  /** Report a paid sale. Recorded once per receipt_id: a repeat answers with the sale as it was (created: false). */
  sale(input: T.PosSaleInput) {
    return this.c.request<T.PosSaleResult>("POST", "/pos/sales", input, { idempotencyKey: `pos-sale-${input.receipt_id}${input.dry_run ? "-dry" : ""}` });
  }
  /** The receipt was cancelled or returned in full: its points and punches are taken back. */
  refund(receiptId: string, reason?: string) {
    return this.c.request<T.Transaction>("POST", "/pos/sales/refund", { receipt_id: receiptId, ...(reason ? { reason } : {}) }, { idempotencyKey: `pos-refund-${receiptId}` });
  }
  /** Check a coupon without using it. */
  checkCoupon(code: string) { return this.c.request<T.Coupon>("GET", `/pos/coupons/${enc(code.trim())}`); }
  /** Use a coupon for a receipt, before payment. The same receipt again answers with result "linked". */
  redeemCoupon(code: string, receiptId: string, opts: { branch_id?: string } = {}) {
    return this.c.request<T.PosCouponResult>("POST", `/pos/coupons/${enc(code.trim())}/redeem`, { receipt_id: receiptId, ...opts },
      { idempotencyKey: `pos-coupon-${code.trim().toUpperCase()}-${receiptId}` });
  }
  /** Points for a reward; returns a single-use coupon to use on the sale. The receipt id keeps a retry from spending twice. */
  redeemReward(rewardId: string, member: T.PosMemberRef, receiptId: string) {
    return this.c.request<T.RewardRedeemResult>("POST", `/pos/rewards/${enc(rewardId)}/redeem`, { member }, { idempotencyKey: `pos-reward-${receiptId}-${rewardId}` });
  }
}

/** Shekels to agorot, without floating-point surprises: 189.9 → 18990. */
export function toAgorot(shekels: number | string): number {
  const n = typeof shekels === "string" ? Number(shekels.replace(/[^\d.-]/g, "")) : shekels;
  if (!Number.isFinite(n)) throw new Error("batler-club: not an amount");
  return Math.round(n * 100);
}

/** The bc_click value from a landing URL (a link in a club message), or null. */
export function clickIdFromUrl(url: string | URL): string | null {
  try {
    const v = new URL(String(url)).searchParams.get(CLICK_PARAM);
    return v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Check a webhook from Batler Club: an endpoint registered in Settings → API → Webhooks (or by
 * webhooks.create), or an automation's "Send to a webhook" step. The request carries
 * x-batler-timestamp and x-batler-signature ("sha256=<hex HMAC-SHA256 of `${timestamp}.${body}`>").
 * For 24 hours after a secret is rotated the header carries two signatures, comma separated
 * (new secret first): either one matching is enough.
 * Pass the raw body exactly as received. Rejects old timestamps (replays).
 */
export async function verifyWebhook(a: { body: string; timestamp: string | null; signature: string | null; secret: string; toleranceSec?: number; now?: number }): Promise<boolean> {
  if (!a.timestamp || !a.signature || !a.secret) return false;
  if (!/^\d{1,12}$/.test(a.timestamp)) return false;
  const ts = Number(a.timestamp);
  const now = Math.floor((a.now ?? Date.now()) / 1000);
  if (!Number.isInteger(ts) || Math.abs(now - ts) > (a.toleranceSec ?? 300)) return false;
  const given = a.signature.split(",").slice(0, 5).map((s) => s.trim().replace(/^sha256=/, "").toLowerCase());
  if (!given.length || given.some((g) => !/^[0-9a-f]{64}$/.test(g))) return false;
  const key = await globalThis.crypto.subtle.importKey("raw", new TextEncoder().encode(a.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${a.timestamp}.${a.body}`)));
  const expected = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  // constant time for each signature, and every one is compared
  let match = false;
  for (const g of given) {
    let diff = 0;
    for (let i = 0; i < 64; i++) diff |= expected.charCodeAt(i) ^ g.charCodeAt(i);
    if (diff === 0) match = true;
  }
  return match;
}

/**
 * Verify a webhook delivery and return its event, typed by `type`; null when the signature, the
 * timestamp or the body is not right (answer 400 then). Pass the raw body and the request headers.
 *
 *   const event = await parseWebhook({ body: await req.text(), headers: req.headers, secret: process.env.BATLER_WEBHOOK_SECRET! });
 *   if (event?.type === "member.created") console.log(event.data.member.phone);
 */
export async function parseWebhook(a: { body: string; headers: Headers | Record<string, string | string[] | undefined>; secret: string; toleranceSec?: number; now?: number }): Promise<T.WebhookEvent | null> {
  const header = (name: string): string | null => {
    if (typeof (a.headers as Headers).get === "function") return (a.headers as Headers).get(name);
    const v = (a.headers as Record<string, string | string[] | undefined>)[name] ?? (a.headers as Record<string, string | string[] | undefined>)[name.toLowerCase()];
    return Array.isArray(v) ? v[0] ?? null : v ?? null;
  };
  const ok = await verifyWebhook({ body: a.body, timestamp: header("x-batler-timestamp"), signature: header("x-batler-signature"), secret: a.secret,
    toleranceSec: a.toleranceSec, now: a.now });
  if (!ok) return null;
  try {
    const event = JSON.parse(a.body) as T.WebhookEvent;
    return event && typeof event === "object" && typeof event.type === "string" && typeof event.id === "string" ? event : null;
  } catch {
    return null;
  }
}
