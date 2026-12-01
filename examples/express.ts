// Express: a coupon check for your checkout, and a webhook from a club automation.
import express from "express";
import { BatlerClub, BatlerClubError, verifyWebhook } from "batler-club";

const club = new BatlerClub({ secretKey: process.env.BATLER_CLUB_SECRET_KEY! });
const app = express();

// the checkout asks the server; the browser never talks to Batler Club with the secret key
app.post("/checkout/coupon", express.json(), async (req, res) => {
  try {
    const coupon = await club.coupons.check(String(req.body.code ?? ""));
    if (coupon.status !== "issued" || coupon.kind === "item") return res.json({ ok: false });
    res.json({ ok: true, title: coupon.title, discount_agorot: club.coupons.discountFor(coupon, Number(req.body.total_agorot)) });
  } catch (e) {
    if (e instanceof BatlerClubError && e.status === 404) return res.json({ ok: false });
    throw e;
  }
});
// after payment: club.coupons.redeem(code, { order_id })

// a club automation's "send to a webhook" step: check the signature on the raw body
app.post("/hooks/batler", express.raw({ type: "application/json" }), async (req, res) => {
  const ok = await verifyWebhook({
    body: req.body.toString("utf8"), timestamp: req.header("x-batler-timestamp") ?? null,
    signature: req.header("x-batler-signature") ?? null, secret: process.env.BATLER_CLUB_WEBHOOK_SECRET!,
  });
  if (!ok) return res.status(401).end();
  const event = JSON.parse(req.body.toString("utf8"));
  console.log("member", event.member.id, "reached the step");
  res.status(204).end();
});

app.listen(3000);
