import { Router } from "express";
import mongoose from "mongoose";

export const healthRouter = Router();
healthRouter.get("/", (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({
    status: connected ? "ok" : "degraded",
    service: "eyra-api",
    database: connected ? "connected" : "disconnected",
    timestamp: new Date().toISOString()
  });
});
