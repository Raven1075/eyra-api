import { Router } from "express";
import { createHash, createHmac } from "node:crypto";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requireRoles } from "../middleware/workspaceAccess.js";
import { Workspace } from "../models/Workspace.js";

export const mmluxeIntegrationRouter = Router();

mmluxeIntegrationRouter.use(authenticate, requireWorkspace, requireRoles("owner", "admin"));

async function fetchMmluxe(path: string, method: "GET" | "PATCH" | "POST" = "GET", body?: string): Promise<Response> {
  const secret = process.env.MMLUXE_INTEGRATION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("M&M Luxe House integration is not configured on EYRA.");
  }
  const timestamp = String(Date.now());
  const bodyHash = method === "GET" ? "" : createHash("sha256").update(body || "").digest("hex");
  const canonicalPath = path.split("?")[0];
  const canonical = [timestamp, method, canonicalPath, bodyHash].filter((value, index) => index < 3 || value).join("\n");
  const signature = createHmac("sha256", secret).update(canonical).digest("hex");
  return fetch(`https://mm-luxehouse-1.onrender.com${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
      "X-Eyra-Timestamp": timestamp,
      "X-Eyra-Signature": signature
    },
    ...(body ? { body } : {}),
    signal: AbortSignal.timeout(15000)
  });
}

async function requireBusinessWorkspace(workspaceId: string) {
  const workspace = await Workspace.findById(workspaceId).select("type").lean();
  return Boolean(workspace && workspace.type === "business");
}

mmluxeIntegrationRouter.get("/catalogue", async (req, res, next) => {
  try {
    if (!await requireBusinessWorkspace(req.auth!.workspaceId!.toString())) {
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

    const payload = await upstream.json() as { categories?: unknown; products?: unknown };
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


mmluxeIntegrationRouter.get("/management/catalogue", async (req, res, next) => {
  try {
    if (!await requireBusinessWorkspace(req.auth!.workspaceId!.toString())) {
      res.status(403).json({ error: "A business workspace is required to manage the M&M Luxe House catalogue." });
      return;
    }
    const params = new URLSearchParams({
      page: String(Math.max(1, Number(req.query.page) || 1)),
      limit: String(Math.min(100, Math.max(1, Number(req.query.limit) || 50)))
    });
    if (typeof req.query.search === "string" && req.query.search.trim()) {
      params.set("search", req.query.search.trim().slice(0, 100));
    }
    let upstream: Response;
    try {
      upstream = await fetchMmluxe(`/api/integrations/eyra/management/catalogue?${params.toString()}`);
    } catch {
      res.status(502).json({ error: "M&M Luxe House catalogue service is temporarily unreachable." });
      return;
    }
    if (!upstream.ok) {
      res.status(502).json({ error: "M&M Luxe House management catalogue could not be loaded." });
      return;
    }
    const payload = await upstream.json() as Record<string, unknown>;
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ store: "M&M Luxe House", connected: true, syncedAt: new Date().toISOString(), ...payload });
  } catch (error) {
    next(error);
  }
});

mmluxeIntegrationRouter.get("/orders", async (req, res, next) => {
  try {
    if (!await requireBusinessWorkspace(req.auth!.workspaceId!.toString())) {
      res.status(403).json({ error: "A business workspace is required to access M&M Luxe House orders." });
      return;
    }
    let upstream: Response;
    try {
      upstream = await fetchMmluxe("/api/integrations/eyra/orders?limit=50");
    } catch (error) {
      const message = error instanceof Error && error.message.includes("not configured")
        ? error.message
        : "M&M Luxe House is temporarily unreachable. Try again shortly.";
      res.status(502).json({ error: message });
      return;
    }
    if (!upstream.ok) {
      res.status(502).json({ error: "M&M Luxe House orders could not be loaded. Check the private integration secret on both services." });
      return;
    }
    const payload = await upstream.json() as { orders?: unknown[]; pagination?: unknown };
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      store: "M&M Luxe House",
      connected: true,
      syncedAt: new Date().toISOString(),
      orders: Array.isArray(payload.orders) ? payload.orders : [],
      pagination: payload.pagination || null
    });
  } catch (error) {
    next(error);
  }
});

mmluxeIntegrationRouter.get("/overview", async (req, res, next) => {
  try {
    if (!await requireBusinessWorkspace(req.auth!.workspaceId!.toString())) {
      res.status(403).json({ error: "A business workspace is required to manage M&M Luxe House." });
      return;
    }
    let upstream: Response;
    try {
      upstream = await fetchMmluxe("/api/integrations/eyra/overview");
    } catch (error) {
      const message = error instanceof Error && error.message.includes("not configured")
        ? error.message
        : "M&M Luxe House is temporarily unreachable. Try again shortly.";
      res.status(502).json({ error: message });
      return;
    }
    if (!upstream.ok) {
      res.status(502).json({ error: "M&M Luxe House overview could not be loaded." });
      return;
    }
    const payload = await upstream.json() as Record<string, unknown>;
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ...payload, connected: true, syncedAt: new Date().toISOString() });
  } catch (error) {
    next(error);
  }
});

mmluxeIntegrationRouter.patch("/orders/:id/status", async (req, res, next) => {
  try {
    if (!await requireBusinessWorkspace(req.auth!.workspaceId!.toString())) {
      res.status(403).json({ error: "A business workspace is required to manage M&M Luxe House orders." });
      return;
    }
    const status = req.body?.status;
    const expectedStatus = req.body?.expectedStatus;
    const allowed = ["new", "confirmed", "processing", "dispatched", "delivered"];
    if (!allowed.includes(status) || !allowed.includes(expectedStatus)) {
      res.status(400).json({ error: "A valid order status and expected status are required." });
      return;
    }
    const path = `/api/integrations/eyra/orders/${encodeURIComponent(req.params.id)}/status`;
    const body = JSON.stringify({ status, expectedStatus, workspaceId: req.auth!.workspaceId!.toString() });
    let upstream: Response;
    try {
      upstream = await fetchMmluxe(path, "PATCH", body);
    } catch {
      res.status(502).json({ error: "M&M Luxe House is temporarily unreachable. Try again shortly." });
      return;
    }
    const payload = await upstream.json().catch(() => ({})) as Record<string, unknown>;
    if (!upstream.ok) {
      const statusCode = upstream.status === 404 ? 404 : upstream.status === 409 ? 409 : 502;
      res.status(statusCode).json({ error: payload.error || "The order status could not be updated." });
      return;
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.json(payload);
  } catch (error) {
    next(error);
  }
});


async function proxyMmluxeManagement(req: any, res: any, next: any, method: "POST" | "PATCH", path: string) {
  try {
    if (!await requireBusinessWorkspace(req.auth!.workspaceId!.toString())) {
      res.status(403).json({ error: "A business workspace is required to manage M&M Luxe House." });
      return;
    }
    const body = method === "PATCH" || method === "POST" ? JSON.stringify(req.body || {}) : undefined;
    let upstream: Response;
    try { upstream = await fetchMmluxe(path, method, body); }
    catch { res.status(502).json({ error: "M&M Luxe House management service is temporarily unreachable." }); return; }
    const payload = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      res.status(upstream.status === 404 || upstream.status === 409 || upstream.status === 400 ? upstream.status : 502).json(payload);
      return;
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.status(upstream.status).json(payload);
  } catch (error) { next(error); }
}

mmluxeIntegrationRouter.patch("/management/products/:id", (req, res, next) =>
  proxyMmluxeManagement(req, res, next, "PATCH", `/api/integrations/eyra/management/products/${encodeURIComponent(req.params.id)}`));
mmluxeIntegrationRouter.post("/management/categories", (req, res, next) =>
  proxyMmluxeManagement(req, res, next, "POST", "/api/integrations/eyra/management/categories"));
mmluxeIntegrationRouter.patch("/management/categories/:id", (req, res, next) =>
  proxyMmluxeManagement(req, res, next, "PATCH", `/api/integrations/eyra/management/categories/${encodeURIComponent(req.params.id)}`));
mmluxeIntegrationRouter.post("/management/brands", (req, res, next) =>
  proxyMmluxeManagement(req, res, next, "POST", "/api/integrations/eyra/management/brands"));
mmluxeIntegrationRouter.patch("/management/brands/:id", (req, res, next) =>
  proxyMmluxeManagement(req, res, next, "PATCH", `/api/integrations/eyra/management/brands/${encodeURIComponent(req.params.id)}`));
