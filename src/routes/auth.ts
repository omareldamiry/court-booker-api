import { Elysia, t } from "elysia";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { users } from "../db/schema";
import { hashPassword, verifyPassword } from "../utils/password";
import { jwtConfig } from "../utils/jwt";
import { getUserFromToken } from "../utils/auth";
import bearer from "@elysiajs/bearer";

export const authRoutes = new Elysia({ prefix: "/auth" })
  .use(jwtConfig)
  .use(bearer())
  .post(
    "/register",
    async ({ body, jwt, set }) => {
      const { email, password, name, phone, role } = body;

      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existing) {
        set.status = 409;
        return { error: "User with this email already exists" };
      }

      const passwordHash = await hashPassword(password);

      const [user] = await db
        .insert(users)
        .values({
          email,
          passwordHash,
          name,
          phone,
          role: role || "player",
        })
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          phone: users.phone,
          role: users.role,
          createdAt: users.createdAt,
        });

      if (!user) {
        set.status = 500;
        return { error: "Failed to create user" };
      }

      const token = await jwt.sign({ sub: user.id, role: user.role });

      return { user, token };
    },
    {
      body: t.Object({
        email: t.String({ format: "email" }),
        password: t.String({ minLength: 8 }),
        name: t.String({ minLength: 1 }),
        phone: t.Optional(t.String()),
        role: t.Optional(
          t.Union([
            t.Literal("player"),
            t.Literal("court_owner"),
            t.Literal("admin"),
          ])
        ),
      }),
    }
  )
  .post(
    "/login",
    async ({ body, jwt, set }) => {
      const { email, password } = body;

      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (!user) {
        set.status = 401;
        return { error: "Invalid email or password" };
      }

      const isValid = await verifyPassword(password, user.passwordHash);
      if (!isValid) {
        set.status = 401;
        return { error: "Invalid email or password" };
      }

      const token = await jwt.sign({ sub: user.id, role: user.role });

      return {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          phone: user.phone,
          role: user.role,
          createdAt: user.createdAt,
        },
        token,
      };
    },
    {
      body: t.Object({
        email: t.String({ format: "email" }),
        password: t.String(),
      }),
    }
  )
  .get("/me", async ({ jwt, bearer: bearerToken, set }) => {
    const user = await getUserFromToken(
      (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
      bearerToken
    );
    if (!user) {
      set.status = 401;
      return { error: "Unauthorized" };
    }
    return { user };
  })
  .put(
    "/profile",
    async ({ body, jwt, bearer: bearerToken, set }) => {
      const user = await getUserFromToken(
        (token: string) => jwt.verify(token) as Promise<{ sub?: string } | false>,
        bearerToken
      );
      if (!user) {
        set.status = 401;
        return { error: "Unauthorized" };
      }

      const [updated] = await db
        .update(users)
        .set({
          ...body,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          phone: users.phone,
          role: users.role,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
        });

      return { user: updated };
    },
    {
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        phone: t.Optional(t.String()),
      }),
    }
  );
