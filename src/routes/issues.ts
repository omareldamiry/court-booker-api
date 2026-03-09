import { Elysia, t } from "elysia";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { courtIssues, courts } from "../db/schema";
import { jwtConfig } from "../utils/jwt";
import { getUserFromToken } from "../utils/auth";
import bearer from "@elysiajs/bearer";

export const issueRoutes = new Elysia({ prefix: "/issues" })
  .use(jwtConfig)
  .use(bearer())
  // Report an issue with a court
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
        .select({ id: courts.id })
        .from(courts)
        .where(eq(courts.id, body.courtId))
        .limit(1);

      if (!court) {
        set.status = 404;
        return { error: "Court not found" };
      }

      const [issue] = await db
        .insert(courtIssues)
        .values({
          courtId: body.courtId,
          reportedBy: user.id,
          title: body.title,
          description: body.description,
        })
        .returning();

      return { issue };
    },
    {
      body: t.Object({
        courtId: t.String(),
        title: t.String({ minLength: 1 }),
        description: t.String({ minLength: 1 }),
      }),
    }
  )
  // Get user's reported issues
  .get("/my", async ({ jwt, bearer: bearerToken, set }) => {
    const user = await getUserFromToken(
      (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
      bearerToken
    );
    if (!user) {
      set.status = 401;
      return { error: "Unauthorized" };
    }

    const issues = await db
      .select({
        id: courtIssues.id,
        title: courtIssues.title,
        description: courtIssues.description,
        status: courtIssues.status,
        createdAt: courtIssues.createdAt,
        courtName: courts.name,
      })
      .from(courtIssues)
      .leftJoin(courts, eq(courtIssues.courtId, courts.id))
      .where(eq(courtIssues.reportedBy, user.id))
      .orderBy(courtIssues.createdAt);

    return { issues };
  });
