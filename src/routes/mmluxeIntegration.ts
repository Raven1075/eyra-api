import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requireRoles } from "../middleware/workspaceAccess.js";
import { Workspace } from "../models/Workspace.js";

export const mmluxeIntegrationRouter = Router();

mmluxeIntegrationRouter.use(authenticate, requireWorkspace, requireRoles("owner", "admin"));

mmluxeIntegrationRouter.get("/catalogue", async (req, res, next) => {
  try {
    const workspace = await Workspace.findById(req.auth!.workspaceId!).select("type").lean();
    if (!workspace || workspace.type !== "business") {
      res.status(403).json({ error: "A business workspace is required to connect M&M Luxe House." });
      return;
    }

    let upstream: Response;
    try {
      upstream = await fetch("https://mm-luxehouse-1.onrender.com/api/catalogue", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      res.status(502).json({ error: "M&M Luxe House is temporarily unreachable. Try again shortly." });
      return;
    }

    if (!upstream.ok) {
      res.status(502).json({ error: "M&M Luxe House catalogue could not be loaded." });
      return;
    }

    const payload = await upstream.json() as {
      categories?: unknown;
      products?: unknown;
    };

    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      store: "M&M Luxe House",
      connected: true,
      syncedAt: new Date().toISOString(),
      categories: Array.isArray(payload.categories) ? payload.categories : [],
      products: Array.isArray(payload.products) ? payload.products : []
    });
  } catch (error) {
    next(error);
  }
});
