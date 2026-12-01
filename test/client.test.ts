import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BatlerClub, BatlerClubError, clickIdFromUrl, toAgorot, verifyWebhook } from "../src/index";

type Call = { url: string; init: RequestInit & { headers: Record<string, string> } };
function fakeFetch(responses: Array<{ status: number; body?: unknown; headers?: Record<string, string> } | Error>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: Call["init"]) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (!r) throw new Error("no more responses");
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json", ...(r.headers ?? {}) } });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}
const client = (f: typeof fetch, retries = 3) => new BatlerClub({ secretKey: "sk_live_test", baseUrl: "https://club.example/api/v1", fetch: f, maxRetries: retries });

describe("requests", () => {
  it("sends the key, JSON and an idempotency key derived from the order number", async () => {
    const { fn, calls } = fakeFetch([{ status: 201, body: { id: "t1", amount_agorot: 18990 } }]);
    const r = await client(fn).orders.record({ email: "dana@example.com", amount_agorot: 18990, external_id: "1042", click_id: "2f6c1a9e-4b7d-4c1e-9a3f-5d8e7b6a1c20" });
    expect(r).toMatchObject({ id: "t1" });
    expect(calls[0]!.url).toBe("https://club.example/api/v1/transactions");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.headers.authorization).toBe("Bearer sk_live_test");
    expect(calls[0]!.init.headers["idempotency-key"]).toBe("order-api-1042");
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ amount_agorot: 18990, external_id: "1042" });
  });

  it("a write without an order number still carries one key, kept across retries", async () => {
    const { fn, calls } = fakeFetch([{ status: 503 }, new Error("socket hang up"), { status: 201, body: { id: "m1", result: "created" } }]);
    vi.useFakeTimers();
    const p = client(fn).members.upsert({ phone: "050-123-4567", consents: [{ channel: "sms", text: "אני מסכים/ה" }] });
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(await p).toMatchObject({ result: "created" });
    const keys = calls.map((c) => c.init.headers["idempotency-key"]);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("waits for Retry-After on 429", async () => {
    const { fn, calls } = fakeFetch([{ status: 429, headers: { "retry-after": "2" } }, { status: 200, body: { code: "ABC123", status: "issued" } }]);
    vi.useFakeTimers();
    const p = client(fn).coupons.check("abc123");
    await vi.advanceTimersByTimeAsync(1900);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    vi.useRealTimers();
    expect(await p).toMatchObject({ code: "ABC123" });
    expect(calls[1]!.url).toBe("https://club.example/api/v1/coupons/abc123");
    expect(calls[1]!.init.headers["idempotency-key"]).toBeUndefined();
  });

  it("errors carry the API's code; 404 on an order means not a member", async () => {
    const { fn } = fakeFetch([{ status: 404, body: { error: { code: "not_found", message: "Member not found" } } }]);
    const e = await client(fn).orders.record({ phone: "0501234567", amount_agorot: 100, external_id: "9" }).catch((x) => x);
    expect(e).toBeInstanceOf(BatlerClubError);
    expect(e).toMatchObject({ status: 404, code: "not_found", isNotMember: true });
  });

  it("does not retry a 4xx, and gives up after the retries", async () => {
    const bad = fakeFetch([{ status: 422, body: { error: { code: "validation_failed", message: "x" } } }]);
    await expect(client(bad.fn).carts.upsert({ cart_id: "c1", email: "a@b.co", total_agorot: 1, items: [] })).rejects.toMatchObject({ status: 422 });
    expect(bad.calls).toHaveLength(1);
    const down = fakeFetch([{ status: 500 }, { status: 500 }]);
    vi.useFakeTimers();
    const p = client(down.fn, 1).loyalty.get({ phone: "0501234567" }).catch((x) => x);
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(await p).toMatchObject({ status: 500 });
    expect(down.calls).toHaveLength(2);
  });

  it("query strings and paths are encoded", async () => {
    const { fn, calls } = fakeFetch([{ status: 200, body: { data: [], next_cursor: null } }, { status: 200, body: {} }]);
    const c = client(fn);
    await c.members.list({ tag: "VIP לקוחות", limit: 10 });
    await c.loyalty.get({ email: "a+b@x.co" });
    expect(calls[0]!.url).toBe("https://club.example/api/v1/members?tag=VIP+%D7%9C%D7%A7%D7%95%D7%97%D7%95%D7%AA&limit=10");
    expect(calls[1]!.url).toBe("https://club.example/api/v1/loyalty?email=a%2Bb%40x.co");
  });
});

describe("POS protocol", () => {
  const card = "BC1:5b1c3c3e-2f7a-4d8e-9a1b-6c2d3e4f5a6b";
  it("identifies by the scanned card, reports a sale keyed by its receipt, uses coupons per receipt", async () => {
    const { fn, calls } = fakeFetch([
      { status: 200, body: { member: { id: "m1" }, loyalty: null } },
      { status: 201, body: { receipt_id: "TLV-1", created: true } },
      { status: 200, body: { code: "K7M2QX9P", result: "linked" } },
      { status: 200, body: { id: "t1", status: "refunded" } },
      { status: 200, body: { coupon: { code: "X" }, points: { available: 1, pending: 0 } } },
      { status: 200, body: { ok: true } },
    ]);
    const c = client(fn);
    await c.pos.identify({ card });
    await c.pos.sale({ receipt_id: "TLV-1", member: { card }, total_agorot: 6800, coupons: ["K7M2QX9P"] });
    await c.pos.redeemCoupon(" k7m2qx9p ", "TLV-1");
    await c.pos.refund("TLV-1", "returned");
    await c.pos.redeemReward("r1", { phone: "0501234567" }, "TLV-2");
    await c.pos.ping();
    expect(calls.map((x) => `${x.init.method} ${x.url.replace("https://club.example/api/v1", "")}`)).toEqual([
      "POST /pos/identify", "POST /pos/sales", "POST /pos/coupons/k7m2qx9p/redeem", "POST /pos/sales/refund", "POST /pos/rewards/r1/redeem", "GET /pos/ping",
    ]);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ card });
    expect(calls[1]!.init.headers["idempotency-key"]).toBe("pos-sale-TLV-1");
    expect(calls[2]!.init.headers["idempotency-key"]).toBe("pos-coupon-K7M2QX9P-TLV-1");
    expect(JSON.parse(String(calls[2]!.init.body))).toEqual({ receipt_id: "TLV-1" });
    expect(JSON.parse(String(calls[3]!.init.body))).toEqual({ receipt_id: "TLV-1", reason: "returned" });
    expect(calls[4]!.init.headers["idempotency-key"]).toBe("pos-reward-TLV-2-r1");
    expect(calls[5]!.init.headers["idempotency-key"]).toBeUndefined();
  });
});

describe("safety", () => {
  it("refuses to run in a browser and without a key; https only", () => {
    expect(() => new BatlerClub({ secretKey: "" })).toThrow(/secretKey/);
    expect(() => new BatlerClub({ secretKey: "sk", baseUrl: "http://evil.example/api" })).toThrow(/https/);
    const g = globalThis as Record<string, unknown>;
    g.window = {}; g.document = {};
    try { expect(() => new BatlerClub({ secretKey: "sk_live_x" })).toThrow(/server only/); }
    finally { delete g.window; delete g.document; }
  });
});

describe("helpers", () => {
  it("amounts, click ids and coupon discounts", () => {
    expect(toAgorot(189.9)).toBe(18990);
    expect(toAgorot("₪1,234.50".replace(",", ""))).toBe(123450);
    expect(clickIdFromUrl("https://shop.example/p?bc_click=2F6C1A9E-4B7D-4C1E-9A3F-5D8E7B6A1C20")).toBe("2f6c1a9e-4b7d-4c1e-9a3f-5d8e7b6a1c20");
    expect(clickIdFromUrl("https://shop.example/p?bc_click=<script>")).toBeNull();
    const c = new BatlerClub({ secretKey: "sk", fetch: (async () => new Response()) as typeof fetch }).coupons;
    expect(c.discountFor({ kind: "amount", value: 5000, status: "issued" }, 3000)).toBe(3000);
    expect(c.discountFor({ kind: "percent", value: 10, status: "issued" }, 18990)).toBe(1899);
    expect(c.discountFor({ kind: "item", value: 0, status: "issued" }, 18990)).toBe(0);
    expect(c.discountFor({ kind: "amount", value: 5000, status: "redeemed" }, 3000)).toBe(0);
  });

  it("verifies automation webhooks: right signature, fresh timestamp", async () => {
    const secret = "whsec_test", body = JSON.stringify({ event: "automation.step", member: { id: "m1" } });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = "sha256=" + createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    expect(await verifyWebhook({ body, timestamp: ts, signature: sig, secret })).toBe(true);
    expect(await verifyWebhook({ body: body + " ", timestamp: ts, signature: sig, secret })).toBe(false);
    expect(await verifyWebhook({ body, timestamp: ts, signature: sig, secret: "other" })).toBe(false);
    expect(await verifyWebhook({ body, timestamp: String(Number(ts) - 3600), signature: sig, secret })).toBe(false);
    expect(await verifyWebhook({ body, timestamp: null, signature: sig, secret })).toBe(false);
  });
});
