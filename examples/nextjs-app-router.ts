// Next.js (App Router). Two files in your project; shown together here.

// --- middleware.ts: remember the message the visitor came from (30 days) ---------------------
import { NextResponse, type NextRequest } from "next/server";
import { clickIdFromUrl } from "batler-club";

export function middleware(req: NextRequest) {
  const res = NextResponse.next();
  const click = clickIdFromUrl(req.url);
  if (click) res.cookies.set("bc_click", click, { maxAge: 60 * 60 * 24 * 30, sameSite: "lax", secure: true, httpOnly: true, path: "/" });
  return res;
}

// --- app/api/payments/webhook/route.ts: your payment provider's confirmation ------------------
import { BatlerClub, BatlerClubError, toAgorot } from "batler-club";

const club = new BatlerClub({ secretKey: process.env.BATLER_CLUB_SECRET_KEY! });

export async function POST(req: Request) {
  // 1. verify the payment provider's signature first (its own docs); never trust the browser
  const order = await verifiedPaidOrder(req);
  if (!order) return new Response("bad signature", { status: 400 });

  // 2. a member who ticked the club checkbox at checkout (exact wording as the consent text)
  if (order.clubConsent) {
    await club.members.upsert({ email: order.email, phone: order.phone, first_name: order.firstName,
      consents: [{ channel: "email", text: order.clubConsentText }, { channel: "sms", text: order.clubConsentText }] });
  }
  // 3. the order: points, and credit to the campaign the shopper came from
  try {
    await club.orders.record({
      email: order.email, phone: order.phone, external_id: order.id,
      amount_agorot: toAgorot(order.itemsTotal), // goods only, no shipping
      items: order.items.map((i) => ({ name: i.name, quantity: i.qty, price_agorot: toAgorot(i.price), product_id: i.productId })),
      click_id: order.bcClick ?? undefined, // the bc_click cookie, saved with the order at checkout
    });
  } catch (e) {
    if (!(e instanceof BatlerClubError && e.isNotMember)) throw e;
  }
  return new Response("ok");
}

// your payment provider's verification; returns null when the request is not genuine
declare function verifiedPaidOrder(req: Request): Promise<{
  id: string; email: string; phone?: string; firstName?: string; itemsTotal: number; bcClick?: string | null;
  clubConsent: boolean; clubConsentText: string; items: Array<{ name: string; qty: number; price: number; productId?: string }>;
} | null>;
