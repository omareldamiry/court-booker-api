import { Elysia, t } from "elysia";
import { eq, sql, and, gte } from "drizzle-orm";
import { db } from "../db";
import { users, courts, bookings, payments, courtIssues } from "../db/schema";
import { jwtConfig } from "../utils/jwt";
import { getUserFromToken } from "../utils/auth";
import bearer from "@elysiajs/bearer";

export const adminRoutes = new Elysia({ prefix: "/admin" })
  .use(jwtConfig)
  .use(bearer())
  .onBeforeHandle(async ({ jwt, bearer: bearerToken, set }) => {
    const user = await getUserFromToken(
      (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
      bearerToken
    );
    if (!user || user.role !== "admin") {
      set.status = 403;
      return { error: "Admin access required" };
    }
  })
  // List all courts (including unverified)
  .get(
    "/courts",
    async ({ query }) => {
      const { verified, page = "1", limit = "20" } = query;
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const offset = (pageNum - 1) * limitNum;

      const conditions = [];
      if (verified === "true") {
        conditions.push(eq(courts.isVerified, true));
      } else if (verified === "false") {
        conditions.push(eq(courts.isVerified, false));
      }

      const whereClause =
        conditions.length > 0 ? and(...conditions) : undefined;

      const results = await db
        .select({
          id: courts.id,
          name: courts.name,
          address: courts.address,
          city: courts.city,
          size: courts.size,
          maxPlayers: courts.maxPlayers,
          hourlyRate: courts.hourlyRate,
          isVerified: courts.isVerified,
          isActive: courts.isActive,
          createdAt: courts.createdAt,
          ownerName: users.name,
          ownerEmail: users.email,
        })
        .from(courts)
        .leftJoin(users, eq(courts.ownerId, users.id))
        .where(whereClause)
        .limit(limitNum)
        .offset(offset)
        .orderBy(courts.createdAt);

      const countResult = await db
        .select({ count: sql<number>`count(*)` })
        .from(courts)
        .where(whereClause);

      return {
        courts: results,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: Number(countResult[0]?.count ?? 0),
        },
      };
    },
    {
      query: t.Object({
        verified: t.Optional(t.String()),
        page: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    }
  )
  // Verify/reject a court
  .put(
    "/courts/:id/verify",
    async ({ params, body, set }) => {
      const [court] = await db
        .select()
        .from(courts)
        .where(eq(courts.id, params.id))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      const [updated] = await db
        .update(courts)
        .set({
          isVerified: body.verified,
          updatedAt: new Date(),
        })
        .where(eq(courts.id, params.id))
        .returning();

      return {
        court: updated,
        message: body.verified
          ? "Court verified successfully"
          : "Court verification revoked",
      };
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ verified: t.Boolean() }),
    }
  )
  // List all users
  .get(
    "/users",
    async ({ query }) => {
      const { role, page = "1", limit = "20" } = query;
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const offset = (pageNum - 1) * limitNum;

      const conditions = [];
      if (role) {
        conditions.push(
          eq(users.role, role as "player" | "court_owner" | "admin")
        );
      }

      const whereClause =
        conditions.length > 0 ? and(...conditions) : undefined;

      const results = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          phone: users.phone,
          role: users.role,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(whereClause)
        .limit(limitNum)
        .offset(offset)
        .orderBy(users.createdAt);

      const countResult = await db
        .select({ count: sql<number>`count(*)` })
        .from(users)
        .where(whereClause);

      return {
        users: results,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: Number(countResult[0]?.count ?? 0),
        },
      };
    },
    {
      query: t.Object({
        role: t.Optional(t.String()),
        page: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    }
  )
  // List all bookings
  .get(
    "/bookings",
    async ({ query }) => {
      const { status, page = "1", limit = "20" } = query;
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const offset = (pageNum - 1) * limitNum;

      const conditions = [];
      if (status) {
        conditions.push(
          eq(
            bookings.status,
            status as "pending" | "confirmed" | "cancelled" | "completed"
          )
        );
      }

      const whereClause =
        conditions.length > 0 ? and(...conditions) : undefined;

      const results = await db
        .select({
          id: bookings.id,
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
          bookerName: users.name,
          bookerEmail: users.email,
        })
        .from(bookings)
        .leftJoin(courts, eq(bookings.courtId, courts.id))
        .leftJoin(users, eq(bookings.bookedBy, users.id))
        .where(whereClause)
        .limit(limitNum)
        .offset(offset)
        .orderBy(bookings.createdAt);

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
  // Analytics dashboard
  .get("/analytics", async () => {
    const userCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(users);
    const courtCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(courts);
    const bookingCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(bookings);
    const verifiedCourtCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(courts)
      .where(eq(courts.isVerified, true));
    const pendingCourtCount = await db
      .select({ count: sql<number>`count(*)` })
      .from(courts)
      .where(eq(courts.isVerified, false));

    const totalRevenue = await db
      .select({
        total: sql<string>`COALESCE(SUM(CAST(${payments.amount} AS DECIMAL)), 0)`,
      })
      .from(payments)
      .where(eq(payments.status, "completed"));

    const usersByRole = await db
      .select({
        role: users.role,
        count: sql<number>`count(*)`,
      })
      .from(users)
      .groupBy(users.role);

    const bookingsByStatus = await db
      .select({
        status: bookings.status,
        count: sql<number>`count(*)`,
      })
      .from(bookings)
      .groupBy(bookings.status);

    const popularCities = await db
      .select({
        city: courts.city,
        count: sql<number>`count(*)`,
      })
      .from(courts)
      .groupBy(courts.city)
      .orderBy(sql`count(*) DESC`)
      .limit(10);

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0]!;

    const bookingTrend = await db
      .select({
        date: bookings.date,
        count: sql<number>`count(*)`,
      })
      .from(bookings)
      .where(gte(bookings.date, thirtyDaysAgo))
      .groupBy(bookings.date)
      .orderBy(bookings.date);

    return {
      overview: {
        totalUsers: Number(userCount[0]?.count ?? 0),
        totalCourts: Number(courtCount[0]?.count ?? 0),
        totalBookings: Number(bookingCount[0]?.count ?? 0),
        verifiedCourts: Number(verifiedCourtCount[0]?.count ?? 0),
        pendingCourts: Number(pendingCourtCount[0]?.count ?? 0),
        totalRevenue: totalRevenue[0]?.total ?? "0",
      },
      usersByRole,
      bookingsByStatus,
      popularCities,
      bookingTrend,
    };
  })
  // List all issues
  .get(
    "/issues",
    async ({ query }) => {
      const { status, page = "1", limit = "20" } = query;
      const pageNum = parseInt(page);
      const limitNum = parseInt(limit);
      const offset = (pageNum - 1) * limitNum;

      const conditions = [];
      if (status) {
        conditions.push(
          eq(
            courtIssues.status,
            status as "open" | "in_progress" | "resolved" | "closed"
          )
        );
      }

      const whereClause =
        conditions.length > 0 ? and(...conditions) : undefined;

      const results = await db
        .select({
          id: courtIssues.id,
          title: courtIssues.title,
          description: courtIssues.description,
          status: courtIssues.status,
          createdAt: courtIssues.createdAt,
          courtName: courts.name,
          reporterName: users.name,
          reporterEmail: users.email,
        })
        .from(courtIssues)
        .leftJoin(courts, eq(courtIssues.courtId, courts.id))
        .leftJoin(users, eq(courtIssues.reportedBy, users.id))
        .where(whereClause)
        .limit(limitNum)
        .offset(offset)
        .orderBy(courtIssues.createdAt);

      return { issues: results };
    },
    {
      query: t.Object({
        status: t.Optional(t.String()),
        page: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    }
  )
  // Update issue status
  .put(
    "/issues/:id",
    async ({ params, body, set }) => {
      const [issue] = await db
        .select()
        .from(courtIssues)
        .where(eq(courtIssues.id, params.id))
        .limit(1);

      if (!issue) {
        set.status = 404;
        return { error: "Issue not found" };
      }

      const [updated] = await db
        .update(courtIssues)
        .set({
          status: body.status,
          updatedAt: new Date(),
        })
        .where(eq(courtIssues.id, params.id))
        .returning();

      return { issue: updated };
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        status: t.Union([
          t.Literal("open"),
          t.Literal("in_progress"),
          t.Literal("resolved"),
          t.Literal("closed"),
        ]),
      }),
    }
  );
