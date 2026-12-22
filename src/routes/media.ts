import { Router } from "express";
import { randomUUID } from "node:crypto";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import { env } from "../config/env.js";
import { MediaAsset } from "../models/MediaAsset.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace, requirePermission } from "../middleware/workspaceAccess.js";
import { createUploadUrl, objectStorageConfigured } from "../services/objectStorage.js";

export const mediaRouter = Router();
mediaRouter.use(authenticate, requireWorkspace);
const mimeTypes = ["image/jpeg", "image/png", "image/webp", "image/avif", "video/mp4", "video/webm"] as const;
const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(240),
  mimeType: z.enum(mimeTypes),
  sizeBytes: z.number().int().positive().max(100 * 1024 * 1024)
});
const completeSchema = z.object({ assetId: z.string().regex(/^[a-f\d]{24}$/i) });
const storageClient = objectStorageConfigured ? new S3Client({
  region: env.S3_REGION, endpoint: env.S3_ENDPOINT, forcePathStyle: true,
  credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! }
}) : null;

mediaRouter.post("/upload-authorizations", requirePermission("catalogue:write"), async (req, res, next) => {
  try {
    if (!objectStorageConfigured) {
      res.status(503).json({ error: "Media storage is not configured" });
      return;
    }
    const parsed = uploadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid media details", details: parsed.error.flatten() });
      return;
    }
    const safeName = parsed.data.fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
    const storageKey = `workspaces/${req.auth!.workspaceId}/media/${randomUUID()}-${safeName}`;
    const uploadUrl = await createUploadUrl(storageKey, parsed.data.mimeType);
    const asset = await MediaAsset.create({
      workspaceId: req.auth!.workspaceId, storageKey,
      originalName: parsed.data.fileName, mimeType: parsed.data.mimeType,
      sizeBytes: parsed.data.sizeBytes, status: "pending", uploadedBy: req.auth!.userId
    });
    res.status(201).json({ assetId: asset.id, uploadUrl, method: "PUT", headers: { "Content-Type": parsed.data.mimeType }, expiresInSeconds: 600 });
  } catch (error) { next(error); }
});

mediaRouter.post("/complete", requirePermission("catalogue:write"), async (req, res, next) => {
  try {
    const parsed = completeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid asset ID" });
      return;
    }
    if (!storageClient || !env.S3_BUCKET) {
      res.status(503).json({ error: "Media storage is not configured" });
      return;
    }
    const asset = await MediaAsset.findOne({
      _id: parsed.data.assetId, workspaceId: req.auth!.workspaceId, uploadedBy: req.auth!.userId, status: "pending"
    });
    if (!asset) {
      res.status(404).json({ error: "Pending media asset not found" });
      return;
    }
    const head = await storageClient.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: asset.storageKey }));
    if (!head.ContentLength || head.ContentLength !== asset.sizeBytes || head.ContentType !== asset.mimeType) {
      res.status(400).json({ error: "Uploaded file metadata does not match its authorization" });
      return;
    }
    asset.status = "ready";
    if (env.S3_PUBLIC_BASE_URL) asset.publicUrl = `${env.S3_PUBLIC_BASE_URL.replace(/\/$/, "")}/${asset.storageKey}`;
    await asset.save();
    res.json({ asset: { id: asset.id, fileName: asset.originalName, mimeType: asset.mimeType, sizeBytes: asset.sizeBytes, status: asset.status, publicUrl: asset.publicUrl } });
  } catch (error) { next(error); }
});

mediaRouter.get("/", requirePermission("catalogue:read"), async (req, res, next) => {
  try {
    const assets = await MediaAsset.find({
      workspaceId: req.auth!.workspaceId, status: "ready"
    }).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ assets });
  } catch (error) { next(error); }
});
