import type { RequestHandler } from "express";
import { Workspace } from "../models/Workspace.js";

export const requirePersonalWorkspace: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth?.workspaceId) {
      res.status(400).json({ error: "Personal workspace required" });
      return;
    }
    const workspace = await Workspace.findOne({
      _id: req.auth.workspaceId, ownerUserId: req.auth.userId, type: "personal", status: "active"
    }).select("_id").lean();
    if (!workspace) {
      res.status(403).json({ error: "This endpoint is available only in your own personal workspace" });
      return;
    }
    next();
  } catch (error) { next(error); }
};
