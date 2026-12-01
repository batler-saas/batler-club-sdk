// Supabase edge function (Deno): supabase/functions/club-order/index.ts
// Set the secret with: supabase secrets set BATLER_CLUB_SECRET_KEY=sk_live_...
import { BatlerClub, BatlerClubError } from "npm:batler-club";

const club = new BatlerClub({ secretKey: Deno.env.get("BATLER_CLUB_SECRET_KEY")! });

Deno.serve(async (req) => {
  // call this only from your own server-side payment confirmation (check its signature there)
  const { order } = await req.json();
  try {
    const t = await club.orders.record({ email: order.email, amount_agorot: order.amount_agorot, external_id: order.id, click_id: order.bc_click });
    return Response.json({ points: t.points_earned ?? 0 });
  } catch (e) {
    if (e instanceof BatlerClubError && e.isNotMember) return Response.json({ points: 0 });
    throw e;
  }
});
