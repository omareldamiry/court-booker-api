import { Elysia, t } from "elysia";
import { eq, and, ne, sql } from "drizzle-orm";
import { db } from "../db";
import { bookings, bookingPlayers, courts, users } from "../db/schema";
import { jwtConfig } from "../utils/jwt";
import { getUserFromToken } from "../utils/auth";
import bearer from "@elysiajs/bearer";

export const bookingRoutes = new Elysia({ prefix: "/bookings" })
  .use(jwtConfig)
  .use(bearer())
  // Create a booking
  .post(
    "/",
    async ({ body, jwt, bearer: bearerToken, set }) => {
      const user = await getUserFromToken(
        (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
        bearerToken
      );
      if (!user) {
        set.status = 401;
        return { error: "Unauthorized" };
      }

      const [court] = await db
        .select()
        .from(courts)
        .where(eq(courts.id, body.courtId))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      if (!court.isVerified || !court.isActive) {
        set.status = 400;
        return { error: "Court is not available for booking" };
      }

      const conflicting = await db
        .select({ id: bookings.id })
        .from(bookings)
        .where(
          and(
            eq(bookings.courtId, body.courtId),
            eq(bookings.date, body.date),
            eq(bookings.startTime, body.startTime),
            ne(bookings.status, "cancelled")
          )
        )
        .limit(1);

      if (conflicting.length > 0) {
        set.status = 409;
        return { error: "This time slot is already booked" };
      }

      const startParts = body.startTime.split(":").map(Number);
      const endParts = body.endTime.split(":").map(Number);
      const startHour = startParts[0] ?? 0;
      const startMin = startParts[1] ?? 0;
      const endHour = endParts[0] ?? 0;
      const endMin = endParts[1] ?? 0;
      const hours = endHour - startHour + (endMin - startMin) / 60;
      const totalAmount = (hours * parseFloat(court.hourlyRate)).toFixed(2);

      const maxPlayers = body.maxPlayers || court.maxPlayers;

      const [booking] = await db
        .insert(bookings)
        .values({
          courtId: body.courtId,
          bookedBy: user.id,
          date: body.date,
          startTime: body.startTime,
          endTime: body.endTime,
          teamName: body.teamName,
          maxPlayers,
          currentPlayers: 1,
          recurrenceType: body.recurrenceType || "none",
          recurrenceEndDate: body.recurrenceEndDate,
          totalAmount,
          status: "pending",
        })
        .returning();

      if (!booking) {
        set.status = 500;
        return { error: "Failed to create booking" };
      }

      await db.insert(bookingPlayers).values({
        bookingId: booking.id,
        userId: user.id,
      });

      return { booking };
    },
    {
      body: t.Object({
        courtId: t.String(),
        date: t.String(),
        startTime: t.String(),
        endTime: t.String(),
        teamName: t.Optional(t.String()),
        maxPlayers: t.Optional(t.Number({ minimum: 1 })),
        recurrenceType: t.Optional(
          t.Union([
            t.Literal("none"),
            t.Literal("daily"),
            t.Literal("weekly"),
            t.Literal("monthly"),
          ])
        ),
        recurrenceEndDate: t.Optional(t.String()),
      }),
    }
  )
  // Get user's bookings
  .get(
    "/",
    async ({ jwt, bearer: bearerToken, set, query }) => {
      const user = await getUserFromToken(
        (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
        bearerToken
      );
      if (!user) {
        set.status = 401;
        return { error: "Unauthorized" };
      }

      const { status, page = "1", limit = "10" } = query;
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const offset = (pageNum - 1) * limitNum;

      const conditions = [eq(bookings.bookedBy, user.id)];
      if (status) {
        conditions.push(
          eq(
            bookings.status,
            status as "pending" | "confirmed" | "cancelled" | "completed"
          )
        );
      }

      const results = await db
        .select({
          id: bookings.id,
          courtId: bookings.courtId,
          date: bookings.date,
          startTime: bookings.startTime,
          endTime: bookings.endTime,
          status: bookings.status,
          teamName: bookings.teamName,
          maxPlayers: bookings.maxPlayers,
          currentPlayers: bookings.currentPlayers,
          recurrenceType: bookings.recurrenceType,
          totalAmount: bookings.totalAmount,
          createdAt: bookings.createdAt,
          courtName: courts.name,
          courtAddress: courts.address,
          courtCity: courts.city,
        })
        .from(bookings)
        .leftJoin(courts, eq(bookings.courtId, courts.id))
        .where(and(...conditions))
        .limit(limitNum)
        .offset(offset)
        .orderBy(bookings.date);

      return { bookings: results };
    },
    {
      query: t.Object({
        status: t.Optional(t.String()),
        page: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    }
  )
  // Get open bookings (teams looking for players)
  .get(
    "/open",
    async ({ query, jwt, bearer: bearerToken, set }) => {
      const user = await getUserFromToken(
        (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
        bearerToken
      );
      if (!user) {
        set.status = 401;
        return { error: "Unauthorized" };
      }

      const { city, date, page = "1", limit = "10" } = query;
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const offset = (pageNum - 1) * limitNum;

      const conditions = [
        ne(bookings.status, "cancelled"),
        ne(bookings.status, "completed"),
        sql`${bookings.currentPlayers} < ${bookings.maxPlayers}`,
      ];

      const results = await db
        .select({
          id: bookings.id,
          courtId: bookings.courtId,
          date: bookings.date,
          startTime: bookings.startTime,
          endTime: bookings.endTime,
          status: bookings.status,
          teamName: bookings.teamName,
          maxPlayers: bookings.maxPlayers,
          currentPlayers: bookings.currentPlayers,
          totalAmount: bookings.totalAmount,
          createdAt: bookings.createdAt,
          courtName: courts.name,
          courtAddress: courts.address,
          courtCity: courts.city,
          courtSize: courts.size,
          bookerName: users.name,
        })
        .from(bookings)
        .leftJoin(courts, eq(bookings.courtId, courts.id))
        .leftJoin(users, eq(bookings.bookedBy, users.id))
        .where(and(...conditions))
        .limit(limitNum)
        .offset(offset)
        .orderBy(bookings.date);

      let filtered = results;
      if (city) {
        filtered = filtered.filter((b) =>
          b.courtCity?.toLowerCase().includes(city.toLowerCase())
        );
      }
      if (date) {
        filtered = filtered.filter((b) => b.date === date);
      }

      return { bookings: filtered };
    },
    {
      query: t.Object({
        city: t.Optional(t.String()),
        date: t.Optional(t.String()),
        page: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    }
  )
  // Get a single booking with players
  .get(
    "/:id",
    async ({ params, jwt, bearer: bearerToken, set }) => {
      const user = await getUserFromToken(
        (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
        bearerToken
      );
      if (!user) {
        set.status = 401;
        return { error: "Unauthorized" };
      }

      const [booking] = await db
        .select({
          id: bookings.id,
          courtId: bookings.courtId,
          bookedBy: bookings.bookedBy,
          date: bookings.date,
          startTime: bookings.startTime,
          endTime: bookings.endTime,
          status: bookings.status,
          teamName: bookings.teamName,
          maxPlayers: bookings.maxPlayers,
          currentPlayers: bookings.currentPlayers,
          recurrenceType: bookings.recurrenceType,
          recurrenceEndDate: bookings.recurrenceEndDate,
          totalAmount: bookings.totalAmount,
          stripePaymentIntentId: bookings.stripePaymentIntentId,
          stripeSubscriptionId: bookings.stripeSubscriptionId,
          createdAt: bookings.createdAt,
          courtName: courts.name,
          courtAddress: courts.address,
          courtCity: courts.city,
          courtSize: courts.size,
          courtHourlyRate: courts.hourlyRate,
        })
        .from(bookings)
        .leftJoin(courts, eq(bookings.courtId, courts.id))
        .where(eq(bookings.id, params.id))
        .limit(1);

      if (!booking) {
        set.status = 404;
        return { error: "Booking not found" };
      }

      const players = await db
        .select({
          id: bookingPlayers.id,
          userId: bookingPlayers.userId,
          joinedAt: bookingPlayers.joinedAt,
          paymentStatus: bookingPlayers.paymentStatus,
          playerName: users.name,
          playerEmail: users.email,
        })
        .from(bookingPlayers)
        .leftJoin(users, eq(bookingPlayers.userId, users.id))
        .where(eq(bookingPlayers.bookingId, params.id));

      return { booking, players };
    },
    {
      params: t.Object({ id: t.String() }),
    }
  )
  // Update booking
  .put(
    "/:id",
    async ({ params, body, jwt, bearer: bearerToken, set }) => {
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
        .where(eq(bookings.id, params.id))
        .limit(1);

      if (!booking) {
        set.status = 404;
        return { error: "Booking not found" };
      }

      if (booking.bookedBy !== user.id && user.role !== "admin") {
        set.status = 403;
        return { error: "You can only update your own bookings" };
      }

      const [updated] = await db
        .update(bookings)
        .set({
          ...body,
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, params.id))
        .returning();

      return { booking: updated };
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        teamName: t.Optional(t.String()),
        maxPlayers: t.Optional(t.Number({ minimum: 1 })),
        status: t.Optional(
          t.Union([
            t.Literal("pending"),
            t.Literal("confirmed"),
            t.Literal("cancelled"),
            t.Literal("completed"),
          ])
        ),
      }),
    }
  )
  // Cancel booking
  .delete(
    "/:id",
    async ({ params, jwt, bearer: bearerToken, set }) => {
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
        .where(eq(bookings.id, params.id))
        .limit(1);

      if (!booking) {
        set.status = 404;
        return { error: "Booking not found" };
      }

      if (booking.bookedBy !== user.id && user.role !== "admin") {
        set.status = 403;
        return { error: "You can only cancel your own bookings" };
      }

      const [cancelled] = await db
        .update(bookings)
        .set({
          status: "cancelled",
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, params.id))
        .returning();

      return { booking: cancelled };
    },
    {
      params: t.Object({ id: t.String() }),
    }
  )
  // Join a team/booking
  .post(
    "/:id/join",
    async ({ params, jwt, bearer: bearerToken, set }) => {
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
        .where(eq(bookings.id, params.id))
        .limit(1);

      if (!booking) {
        set.status = 404;
        return { error: "Booking not found" };
      }

      if (booking.status === "cancelled" || booking.status === "completed") {
        set.status = 400;
        return { error: "Cannot join a cancelled or completed booking" };
      }

      if (booking.currentPlayers >= booking.maxPlayers) {
        set.status = 400;
        return { error: "This booking is already full" };
      }

      const [existing] = await db
        .select({ id: bookingPlayers.id })
        .from(bookingPlayers)
        .where(
          and(
            eq(bookingPlayers.bookingId, params.id),
            eq(bookingPlayers.userId, user.id)
          )
        )
        .limit(1);

      if (existing) {
        set.status = 409;
        return { error: "You have already joined this booking" };
      }

      await db.insert(bookingPlayers).values({
        bookingId: params.id,
        userId: user.id,
      });

      const [updated] = await db
        .update(bookings)
        .set({
          currentPlayers: booking.currentPlayers + 1,
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, params.id))
        .returning();

      return { booking: updated, message: "Successfully joined the team" };
    },
    {
      params: t.Object({ id: t.String() }),
    }
  )
  // Leave a team/booking
  .post(
    "/:id/leave",
    async ({ params, jwt, bearer: bearerToken, set }) => {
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
        .where(eq(bookings.id, params.id))
        .limit(1);

      if (!booking) {
        set.status = 404;
        return { error: "Booking not found" };
      }

      if (booking.bookedBy === user.id) {
        set.status = 400;
        return {
          error: "The booking creator cannot leave. Cancel the booking instead.",
        };
      }

      const [playerRecord] = await db
        .select({ id: bookingPlayers.id })
        .from(bookingPlayers)
        .where(
          and(
            eq(bookingPlayers.bookingId, params.id),
            eq(bookingPlayers.userId, user.id)
          )
        )
        .limit(1);

      if (!playerRecord) {
        set.status = 400;
        return { error: "You are not in this booking" };
      }

      await db
        .delete(bookingPlayers)
        .where(eq(bookingPlayers.id, playerRecord.id));

      const [updated] = await db
        .update(bookings)
        .set({
          currentPlayers: booking.currentPlayers - 1,
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, params.id))
        .returning();

      return { booking: updated, message: "Successfully left the team" };
    },
    {
      params: t.Object({ id: t.String() }),
    }
  );
