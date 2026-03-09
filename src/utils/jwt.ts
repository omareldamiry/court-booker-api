import jwt from "@elysiajs/jwt";

export const jwtConfig = jwt({
  name: "jwt",
  secret: process.env.JWT_SECRET || "court-booker-super-secret-key-change-in-production",
  exp: "7d",
});
