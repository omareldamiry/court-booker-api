import { eq } from "drizzle-orm";
import { db } from "../db";
import { users } from "../db/schema";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: "player" | "court_owner" | "admin";
  createdAt: Date;
};

export async function getUserFromToken(
  jwtVerify: (token: string) => Promise<{ sub?: string } | false>,
  bearerToken: string | undefined
): Promise<AuthUser | null> {
  if (!bearerToken) return null;

  const payload = await jwtVerify(bearerToken);
  if (!payload || !payload.sub) return null;

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      phone: users.phone,
      role: users.role,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, payload.sub))
    .limit(1);

  return user ?? null;
}
