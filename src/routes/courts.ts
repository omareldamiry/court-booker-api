import { Elysia, t } from "elysia";
import { eq, and, ilike, sql } from "drizzle-orm";
import { db } from "../db";
import { courts, courtAvailability, users } from "../db/schema";
import { jwtConfig } from "../utils/jwt";
import { getUserFromToken } from "../utils/auth";
import bearer from "@elysiajs/bearer";

export const courtRoutes = new Elysia({ prefix: "/courts" })
  .use(jwtConfig)
  .use(bearer())
  // Get all verified courts (public listing)
  .get(
    "/",
    async ({ query }) => {
      const { city, size, minRate, maxRate, page = "1", limit = "10" } = query;
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const offset = (pageNum - 1) * limitNum;

      const conditions = [eq(courts.isVerified, true), eq(courts.isActive, true)];

      if (city) {
        conditions.push(ilike(courts.city, `%${city}%`));
      }
      if (size) {
        conditions.push(eq(courts.size, size));
      }

      const whereClause = and(...conditions);

      const results = await db
        .select({
          id: courts.id,
          name: courts.name,
          description: courts.description,
          address: courts.address,
          city: courts.city,
          latitude: courts.latitude,
          longitude: courts.longitude,
          size: courts.size,
          maxPlayers: courts.maxPlayers,
          hourlyRate: courts.hourlyRate,
          isVerified: courts.isVerified,
          imageUrl: courts.imageUrl,
          createdAt: courts.createdAt,
          ownerName: users.name,
        })
        .from(courts)
        .leftJoin(users, eq(courts.ownerId, users.id))
        .where(whereClause)
        .limit(limitNum)
        .offset(offset);

      let filtered = results;
      if (minRate) {
        filtered = filtered.filter(
          (c) => parseFloat(c.hourlyRate) >= parseFloat(minRate)
        );
      }
      if (maxRate) {
        filtered = filtered.filter(
          (c) => parseFloat(c.hourlyRate) <= parseFloat(maxRate)
        );
      }

      const countResult = await db
        .select({ count: sql<number>`count(*)` })
        .from(courts)
        .where(whereClause);

      return {
        courts: filtered,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: Number(countResult[0]?.count ?? 0),
        },
      };
    },
    {
      query: t.Object({
        city: t.Optional(t.String()),
        size: t.Optional(t.String()),
        minRate: t.Optional(t.String()),
        maxRate: t.Optional(t.String()),
        page: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    }
  )
  // Get single court
  .get(
    "/:id",
    async ({ params, set }) => {
      const [court] = await db
        .select({
          id: courts.id,
          ownerId: courts.ownerId,
          name: courts.name,
          description: courts.description,
          address: courts.address,
          city: courts.city,
          latitude: courts.latitude,
          longitude: courts.longitude,
          size: courts.size,
          maxPlayers: courts.maxPlayers,
          hourlyRate: courts.hourlyRate,
          isVerified: courts.isVerified,
          isActive: courts.isActive,
          imageUrl: courts.imageUrl,
          createdAt: courts.createdAt,
          updatedAt: courts.updatedAt,
          ownerName: users.name,
        })
        .from(courts)
        .leftJoin(users, eq(courts.ownerId, users.id))
        .where(eq(courts.id, params.id))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      const availability = await db
        .select()
        .from(courtAvailability)
        .where(eq(courtAvailability.courtId, params.id));

      return { court, availability };
    },
    {
      params: t.Object({ id: t.String() }),
    }
  )
  // Get courts owned by current user
  .get("/my/owned", async ({ jwt, bearer: bearerToken, set }) => {
    const user = await getUserFromToken(
      (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
      bearerToken
    );
    if (!user) {
      set.status = 401;
      return { error: "Unauthorized" };
    }
    if (user.role !== "court_owner" && user.role !== "admin") {
      set.status = 403;
      return { error: "Only court owners can view their courts" };
    }

    const ownedCourts = await db
      .select()
      .from(courts)
      .where(eq(courts.ownerId, user.id));

    return { courts: ownedCourts };
  })
  // Create court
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
      if (user.role !== "court_owner" && user.role !== "admin") {
        set.status = 403;
        return { error: "Only court owners can create courts" };
      }

      const [court] = await db
        .insert(courts)
        .values({
          ownerId: user.id,
          ...body,
        })
        .returning();

      return { court };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1 }),
        description: t.Optional(t.String()),
        address: t.String({ minLength: 1 }),
        city: t.String({ minLength: 1 }),
        latitude: t.Optional(t.String()),
        longitude: t.Optional(t.String()),
        size: t.String({ minLength: 1 }),
        maxPlayers: t.Number({ minimum: 2 }),
        hourlyRate: t.String(),
        imageUrl: t.Optional(t.String()),
      }),
    }
  )
  // Update court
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

      const [court] = await db
        .select()
        .from(courts)
        .where(eq(courts.id, params.id))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      if (court.ownerId !== user.id && user.role !== "admin") {
        set.status = 403;
        return { error: "You can only update your own courts" };
      }

      const [updated] = await db
        .update(courts)
        .set({
          ...body,
          updatedAt: new Date(),
        })
        .where(eq(courts.id, params.id))
        .returning();

      return { court: updated };
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        description: t.Optional(t.String()),
        address: t.Optional(t.String({ minLength: 1 })),
        city: t.Optional(t.String({ minLength: 1 })),
        latitude: t.Optional(t.String()),
        longitude: t.Optional(t.String()),
        size: t.Optional(t.String({ minLength: 1 })),
        maxPlayers: t.Optional(t.Number({ minimum: 2 })),
        hourlyRate: t.Optional(t.String()),
        isActive: t.Optional(t.Boolean()),
        imageUrl: t.Optional(t.String()),
      }),
    }
  )
  // Delete court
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

      const [court] = await db
        .select()
        .from(courts)
        .where(eq(courts.id, params.id))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      if (court.ownerId !== user.id && user.role !== "admin") {
        set.status = 403;
        return { error: "You can only delete your own courts" };
      }

      await db.delete(courts).where(eq(courts.id, params.id));

      return { message: "Court deleted successfully" };
    },
    {
      params: t.Object({ id: t.String() }),
    }
  )
  // Set court availability
  .post(
    "/:id/availability",
    async ({ params, body, jwt, bearer: bearerToken, set }) => {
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
        .where(eq(courts.id, params.id))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      if (court.ownerId !== user.id && user.role !== "admin") {
        set.status = 403;
        return { error: "You can only manage availability for your own courts" };
      }

      await db
        .delete(courtAvailability)
        .where(eq(courtAvailability.courtId, params.id));

      if (body.slots.length > 0) {
        const slots = body.slots.map((slot) => ({
          courtId: params.id,
          dayOfWeek: slot.dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
        }));

        await db.insert(courtAvailability).values(slots);
      }

      const availability = await db
        .select()
        .from(courtAvailability)
        .where(eq(courtAvailability.courtId, params.id));

      return { availability };
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        slots: t.Array(
          t.Object({
            dayOfWeek: t.Number({ minimum: 0, maximum: 6 }),
            startTime: t.String(),
            endTime: t.String(),
          })
        ),
      }),
    }
  )
  // Get court availability
  .get(
    "/:id/availability",
    async ({ params, set }) => {
      const [court] = await db
        .select({ id: courts.id })
        .from(courts)
        .where(eq(courts.id, params.id))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      const availability = await db
        .select()
        .from(courtAvailability)
        .where(eq(courtAvailability.courtId, params.id));

      return { availability };
    },
    {
      params: t.Object({ id: t.String() }),
    }
  );
