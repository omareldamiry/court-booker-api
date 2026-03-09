import { Elysia, t } from "elysia";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { db } from "../db";
import { bookings, bookingPlayers, payments } from "../db/schema";
import { jwtConfig } from "../utils/jwt";
import { getUserFromToken } from "../utils/auth";
import bearer from "@elysiajs/bearer";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || "sk_test_placeholder");

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_placeholder";

export const paymentRoutes = new Elysia({ prefix: "/payments" })
  .use(jwtConfig)
  .use(bearer())
  // Create a checkout session for a booking
  .post(
    "/checkout",
    async ({ body, jwt, bearer: bearerToken, set }) => {
      const user = await getUserFromToken(
        (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
        bearerToken
      );
      if (!user) {
        set.status = 401;
        return { error: "Unauthorized" };
      }

      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, body.bookingId))
        .limit(1);

      if (!booking) {
        set.status = 404;
        return { error: "Booking not found" };
      }

      const totalAmount = parseFloat(booking.totalAmount);
      const perPlayerAmount = Math.ceil((totalAmount / booking.maxPlayers) * 100);

      const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173";

      if (booking.recurrenceType !== "none") {
        let interval: "day" | "week" | "month" = "month";
        if (booking.recurrenceType === "daily") {
          interval = "day";
        } else if (booking.recurrenceType === "weekly") {
          interval = "week";
        }

        const session = await stripe.checkout.sessions.create({
          mode: "subscription",
          payment_method_types: ["card"],
          line_items: [
            {
              price_data: {
                currency: "usd",
                product_data: {
                  name: `Court Booking - ${booking.teamName || "Team"}`,
                  description: `Recurring ${booking.recurrenceType} booking`,
                },
                unit_amount: perPlayerAmount,
                recurring: { interval },
              },
              quantity: 1,
            },
          ],
          metadata: {
            bookingId: booking.id,
            userId: user.id,
            type: "subscription",
          },
          success_url: `${frontendUrl}/bookings/${booking.id}?payment=success`,
          cancel_url: `${frontendUrl}/bookings/${booking.id}?payment=cancelled`,
        });

        return { sessionId: session.id, url: session.url };
      } else {
        const session = await stripe.checkout.sessions.create({
          mode: "payment",
          payment_method_types: ["card"],
          line_items: [
            {
              price_data: {
                currency: "usd",
                product_data: {
                  name: `Court Booking - ${booking.teamName || "Team"}`,
                  description: `One-time booking on ${booking.date}`,
                },
                unit_amount: perPlayerAmount,
              },
              quantity: 1,
            },
          ],
          metadata: {
            bookingId: booking.id,
            userId: user.id,
            type: "one_time",
          },
          success_url: `${frontendUrl}/bookings/${booking.id}?payment=success`,
          cancel_url: `${frontendUrl}/bookings/${booking.id}?payment=cancelled`,
        });

        return { sessionId: session.id, url: session.url };
      }
    },
    {
      body: t.Object({
        bookingId: t.String(),
      }),
    }
  )
  // Get user's payments
  .get("/", async ({ jwt, bearer: bearerToken, set }) => {
    const user = await getUserFromToken(
      (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
      bearerToken
    );
    if (!user) {
      set.status = 401;
      return { error: "Unauthorized" };
    }

    const userPayments = await db
      .select()
      .from(payments)
      .where(eq(payments.userId, user.id))
      .orderBy(payments.createdAt);

    return { payments: userPayments };
  })
  // Stripe webhook
  .post(
    "/webhook",
    async ({ request, set }) => {
      const body = await request.text();
      const signature = request.headers.get("stripe-signature");

      if (!signature) {
        set.status = 400;
        return { error: "Missing Stripe signature" };
      }

      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(body, signature, WEBHOOK_SECRET);
      } catch {
        set.status = 400;
        return { error: "Invalid webhook signature" };
      }

      switch (event.type) {
        case "checkout.session.completed": {
          const session = event.data.object as Stripe.Checkout.Session;
          const bookingId = session.metadata?.bookingId;
          const userId = session.metadata?.userId;
          const type = session.metadata?.type;

          if (bookingId && userId) {
            await db.insert(payments).values({
              bookingId,
              userId,
              amount: ((session.amount_total || 0) / 100).toFixed(2),
              type: type === "subscription" ? "subscription" : "one_time",
              status: "completed",
              stripePaymentId:
                typeof session.payment_intent === "string"
                  ? session.payment_intent
                  : null,
            });

            await db
              .update(bookings)
              .set({
                status: "confirmed",
                stripePaymentIntentId:
                  typeof session.payment_intent === "string"
                    ? session.payment_intent
                    : null,
                stripeSubscriptionId:
                  typeof session.subscription === "string"
                    ? session.subscription
                    : null,
                updatedAt: new Date(),
              })
              .where(eq(bookings.id, bookingId));

            await db
              .update(bookingPlayers)
              .set({
                paymentStatus: "completed",
                stripePaymentIntentId:
                  typeof session.payment_intent === "string"
                    ? session.payment_intent
                    : null,
              })
              .where(eq(bookingPlayers.userId, userId));
          }
          break;
        }

        case "customer.subscription.deleted": {
          const subscription = event.data.object as Stripe.Subscription;
          const [booking] = await db
            .select()
            .from(bookings)
            .where(eq(bookings.stripeSubscriptionId, subscription.id))
            .limit(1);

          if (booking) {
            await db
              .update(bookings)
              .set({
                status: "cancelled",
                updatedAt: new Date(),
              })
              .where(eq(bookings.id, booking.id));
          }
          break;
        }
      }

      return { received: true };
    }
  );
