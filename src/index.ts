import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { authRoutes } from "./routes/auth";
import { courtRoutes } from "./routes/courts";
import { bookingRoutes } from "./routes/bookings";
import { paymentRoutes } from "./routes/payments";
import { adminRoutes } from "./routes/admin";
import { issueRoutes } from "./routes/issues";

const app = new Elysia()
  .use(
    cors({
      origin: process.env.FRONTEND_URL || "http://localhost:5173",
      methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      credentials: true,
    })
  )
  .get("/", () => ({
    name: "Court Booker API",
    version: "1.0.0",
    status: "running",
  }))
  .get("/health", () => ({
    status: "ok",
    timestamp: new Date().toISOString(),
  }))
  .group("/api", (app) =>
    app
      .use(authRoutes)
      .use(courtRoutes)
      .use(bookingRoutes)
      .use(paymentRoutes)
      .use(adminRoutes)
      .use(issueRoutes)
  )
  .listen(process.env.PORT || 3000);

console.log(
  `🏟️  Court Booker API is running at http://${app.server?.hostname}:${app.server?.port}`
);

export type App = typeof app;
