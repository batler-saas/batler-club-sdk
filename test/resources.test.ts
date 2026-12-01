import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { allPages, BatlerClub, parseWebhook, verifyWebhook, type WebhookEvent } from "../src/index";

type Call = { url: string; init: RequestInit & { headers: Record<string, string> } };
function fakeFetch(responses: Array<{ status: number; body?: unknown }>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: Call["init"]) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (!r) throw new Error("no more responses");
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}
const client = (f: typeof fetch) => new BatlerClub({ secretKey: "sk_live_test", baseUrl: "https://club.example/api/v1", fetch: f, maxRetries: 0 });
const sign = (secret: string, ts: string, body: string) => createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");

describe("the rest of the club", () => {
  it("calls each endpoint with the right method, path and query", async () => {
    const page = { status: 200, body: { data: [], next_cursor: null } };
    const { fn, calls } = fakeFetch(Array.from({ length: 22 }, () => ({ ...page })));
    const c = client(fn);
    await c.club.get();
    await c.orders.list({ member_id: "m1", status: "refunded", limit: 10 });
    await c.orders.get("t/1");
    await c.coupons.list({ status: "issued" });
    await c.coupons.issue({ reward_id: "r1", phone: "0501234567" }, { idempotencyKey: "gift-1" });
    await c.rewards.list({ active: "true" });
    await c.loyalty.tiers();
    await c.segments.list();
    await c.segments.members("s1", { cursor: "abc" });
    await c.lists.list();
    await c.lists.members("l1");
    await c.lists.add("l1", { email: "dana@example.com" });
    await c.lists.remove("l1", "m1");
    await c.tags.list();
    await c.branches.list();
    await c.forms.list();
    await c.campaigns.list({ status: "sent" });
    await c.campaigns.get("c1");
    await c.automations.list({ status: "active" });
    await c.reviews.list({ rating: 5 });
    await c.reviews.reply("v1", "תודה!");
    await c.members.events("m1", { type: "transaction" });
    const seen = calls.map((x) => `${x.init.method} ${x.url.replace("https://club.example/api/v1", "")}`);
    expect(seen).toEqual([
      "GET /club", "GET /transactions?member_id=m1&status=refunded&limit=10", "GET /transactions/t%2F1", "GET /coupons?status=issued", "POST /coupons",
      "GET /rewards?active=true", "GET /tiers", "GET /segments", "GET /segments/s1/members?cursor=abc", "GET /lists", "GET /lists/l1/members",
      "POST /lists/l1/members", "DELETE /lists/l1/members/m1", "GET /tags", "GET /branches", "GET /forms", "GET /campaigns?status=sent",
      "GET /campaigns/c1", "GET /automations?status=active", "GET /reviews?rating=5", "POST /reviews/v1/reply", "GET /members/m1/events?type=transaction",
    ]);
    expect(calls[4]!.init.headers["idempotency-key"]).toBe("gift-1");
    expect(calls[12]!.init.headers["idempotency-key"]).toBeUndefined();
    expect(JSON.parse(String(calls[20]!.init.body))).toEqual({ reply: "תודה!" });
  });

  it("manages webhook endpoints", async () => {
    const ep = { id: "w1", url: "https://hook.eu1.make.com/x", events: ["member.created"], status: "active" };
    const { fn, calls } = fakeFetch([{ status: 201, body: { ...ep, secret: "whsec_abc", result: "created" } }, { status: 200, body: ep }, { status: 200, body: { id: "w1", deleted: true } }]);
    const c = client(fn);
    const made = await c.webhooks.create({ url: ep.url, events: ["member.created"] });
    expect(made.secret).toBe("whsec_abc");
    await c.webhooks.update("w1", { enabled: false });
    await c.webhooks.delete("w1");
    expect(calls.map((x) => x.init.method)).toEqual(["POST", "PATCH", "DELETE"]);
  });

  it("walks every page", async () => {
    const { fn } = fakeFetch([
      { status: 200, body: { data: [{ id: 1 }, { id: 2 }], next_cursor: "n1" } },
      { status: 200, body: { data: [{ id: 3 }], next_cursor: null } },
    ]);
    const c = client(fn);
    const ids: number[] = [];
    for await (const o of allPages((cursor) => c.orders.list({ cursor }))) ids.push((o as unknown as { id: number }).id);
    expect(ids).toEqual([1, 2, 3]);
  });
});

describe("webhook deliveries", () => {
  const secret = "whsec_test_secret_value";
  const body = JSON.stringify({ id: "e1", type: "member.created", created_at: "2026-12-01T10:00:00.000Z", api_version: "2026-11-30", test: false,
    data: { member: { id: "m1", phone: "+972501234567" }, source: "api" } });
  const ts = String(Math.floor(Date.now() / 1000));

  it("accepts any of two signatures (after a secret rotation), and rejects bad ones", async () => {
    const both = `sha256=${sign("whsec_new", ts, body)},sha256=${sign(secret, ts, body)}`;
    expect(await verifyWebhook({ body, timestamp: ts, signature: both, secret })).toBe(true);
    expect(await verifyWebhook({ body, timestamp: ts, signature: both, secret: "whsec_new" })).toBe(true);
    expect(await verifyWebhook({ body, timestamp: ts, signature: both, secret: "whsec_other" })).toBe(false);
    expect(await verifyWebhook({ body, timestamp: ts, signature: `sha256=${sign(secret, ts, body)},sha256=nothex`, secret })).toBe(false);
    expect(await verifyWebhook({ body, timestamp: "1e9", signature: `sha256=${sign(secret, "1e9", body)}`, secret })).toBe(false);
  });

  it("parses a verified delivery into a typed event", async () => {
    const headers = new Headers({ "x-batler-timestamp": ts, "x-batler-signature": `sha256=${sign(secret, ts, body)}` });
    const event = await parseWebhook({ body, headers, secret });
    expect(event?.type).toBe("member.created");
    if (event?.type === "member.created") expect(event.data.member?.phone).toBe("+972501234567");
    // plain objects (Express) work too, and a wrong secret gives null
    const plain = { "x-batler-timestamp": ts, "x-batler-signature": `sha256=${sign(secret, ts, body)}` };
    expect((await parseWebhook({ body, headers: plain, secret }))?.id).toBe("e1");
    expect(await parseWebhook({ body, headers: plain, secret: "nope" })).toBeNull();
    const notJson = "x";
    expect(await parseWebhook({ body: notJson, headers: { "x-batler-timestamp": ts, "x-batler-signature": `sha256=${sign(secret, ts, notJson)}` }, secret })).toBeNull();
    const typed: WebhookEvent["type"] = "points.changed";
    expect(typed).toBe("points.changed");
  });
});
