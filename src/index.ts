import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { healthRouter } from "./routes/health.js";
import { authRouter } from "./routes/auth.js";
import { workspaceRouter } from "./routes/workspaces.js";
import { accountRouter } from "./routes/account.js";
import { catalogueRouter } from "./routes/catalogue.js";
import { mediaRouter } from "./routes/media.js";
import { catalogueImportsRouter } from "./routes/catalogueImports.js";
import { ordersRouter } from "./routes/orders.js";
import { paymentWebhookRouter } from "./routes/paymentWebhooks.js";
import { customersRouter } from "./routes/customers.js";
import { financeRouter } from "./routes/finance.js";
import { deliveryRouter } from "./routes/delivery.js";
import { notificationsRouter } from "./routes/notifications.js";
import { personalRouter } from "./routes/personal.js";
import { mmluxeIntegrationRouter } from "./routes/mmluxeIntegration.js";
import { generateDueRoutineTasks } from "./services/routineScheduler.js";
import { deliverDuePersonalReminders } from "./services/reminderScheduler.js";

async function bootstrap(): Promise<void> {
  await connectDatabase();
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins, credentials: true }));
  app.use(express.json({ limit: "1mb", verify: (req, _res, buffer) => { (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer); } }));
  app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false
  }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 12,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many authentication attempts. Try again later." }
  });

  app.get("/", (_req, res) => res.json({ service: "EYRA API", version: "0.2.0" }));
  app.use("/api/v1/health", healthRouter);
  app.use("/api/v1/auth", authLimiter, authRouter);
  app.use("/api/v1/workspaces", workspaceRouter);
  app.use("/api/v1/account", accountRouter);
  app.use("/api/v1/catalogue", catalogueRouter);
  app.use("/api/v1/media", mediaRouter);
  app.use("/api/v1/catalogue/imports", catalogueImportsRouter);
  app.use("/api/v1/orders", ordersRouter);
  app.use("/api/v1/customers", customersRouter);
  app.use("/api/v1/finance", financeRouter);
  app.use("/api/v1/delivery", deliveryRouter);
  app.use("/api/v1/notifications", notificationsRouter);
  app.use("/api/v1/personal", personalRouter);
  app.use("/api/v1/integrations/mmluxe", mmluxeIntegrationRouter);
  app.use("/api/v1/payment-webhooks", paymentWebhookRouter);
  app.use((_req, res) => res.status(404).json({ error: "Route not found" }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("Unhandled request error", error);
    res.status(500).json({ error: "Internal server error" });
  });

  let reminderJobRunning = false;
  const runReminderJob = async () => {
    if (reminderJobRunning) return;
    reminderJobRunning = true;
    try {
      const delivered = await deliverDuePersonalReminders();
      if (delivered) console.info(`Delivered ${delivered} personal reminder notification(s)`);
    } catch (error) {
      console.error("Personal reminder delivery failed", error);
    } finally {
      reminderJobRunning = false;
    }
  };
  void runReminderJob();
  const reminderTimer = setInterval(() => void runReminderJob(), 15_000);

  let routineJobRunning = false;
  const runRoutineJob = async () => {
    if (routineJobRunning) return;
    routineJobRunning = true;
    try {
      const created = await generateDueRoutineTasks();
      if (created) console.info(`Generated ${created} routine task(s)`);
    } catch (error) {
      console.error("Routine task generation failed", error);
    } finally {
      routineJobRunning = false;
    }
  };
  void runRoutineJob();
  const routineTimer = setInterval(() => void runRoutineJob(), 60_000);

  const server = app.listen(env.PORT, () => console.info(`EYRA API listening on port ${env.PORT}`));
  const shutdown = async () => {
    clearInterval(routineTimer);
    clearInterval(reminderTimer);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}
bootstrap().catch(error => {
  console.error("Failed to start EYRA API", error);
  process.exit(1);
});
