import { Router } from "express";
import { randomBytes, createHash } from "node:crypto";
import argon2 from "argon2";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { Workspace } from "../models/Workspace.js";
import { WorkspaceMembership } from "../models/WorkspaceMembership.js";
import { RefreshSession } from "../models/RefreshSession.js";
import { OneTimeToken } from "../models/OneTimeToken.js";
import { sendAccountEmail } from "../services/email.js";

export const authRouter = Router();

const registerSchema = z.object({
  displayName: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128)
});
const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128)
});
const tokenSchema = z.object({ token: z.string().min(32).max(256) });
const resetSchema = z.object({
  token: z.string().min(32).max(256),
  password: z.string().min(12).max(128)
});

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newOpaqueToken = () => randomBytes(32).toString("base64url");
const expiresInDays = (days: number) => new Date(Date.now() + days * 86400000);

function accessToken(userId: string): string {
  return jwt.sign({ typ: "access" }, env.JWT_ACCESS_SECRET, {
    subject: userId,
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions["expiresIn"],
    issuer: "eyra-api",
    audience: "eyra-mobile"
  });
}

async function issueRefreshSession(userId: string, familyId: string, req: import("express").Request) {
  const rawToken = newOpaqueToken();
  await RefreshSession.create({
    userId, familyId, tokenHash: hashToken(rawToken),
    expiresAt: expiresInDays(env.REFRESH_TOKEN_TTL_DAYS),
    userAgent: req.get("user-agent")?.slice(0, 300),
    ipAddress: req.ip
  });
  return rawToken;
}

async function createOneTimeToken(userId: string, purpose: "verify_email" | "reset_password") {
  const rawToken = newOpaqueToken();
  await OneTimeToken.create({
    userId, tokenHash: hashToken(rawToken), purpose,
    expiresAt: expiresInDays(purpose === "verify_email" ? 24 : 1)
  });
  return rawToken;
}

async function sendVerification(userId: string, email: string) {
  const token = await createOneTimeToken(userId, "verify_email");
  const link = `${env.APP_URL.replace(/\/$/, "")}/verify-email?token=${encodeURIComponent(token)}`;
  await sendAccountEmail(email, "Verify your EYRA account",
    `<p>Verify your EYRA account using the link below. This link expires in 24 hours.</p><p><a href="${link}">Verify email address</a></p>`);
}

authRouter.post("/register", async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid registration details", details: parsed.error.flatten() });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    if (await User.exists({ email })) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }

    const passwordHash = await argon2.hash(parsed.data.password, { type: argon2.argon2id });
    const user = await User.create({
      email, displayName: parsed.data.displayName, passwordHash, status: "pending"
    });
    try {
      const workspace = await Workspace.create({
        name: "Personal", type: "personal", ownerUserId: user._id
      });
      await WorkspaceMembership.create({
        workspaceId: workspace._id, userId: user._id, role: "owner", status: "active",
        permissions: ["*"]
      });
      await sendVerification(user.id, email);
    } catch (error) {
      await WorkspaceMembership.deleteMany({ userId: user._id });
      await Workspace.deleteMany({ ownerUserId: user._id });
      await User.deleteOne({ _id: user._id });
      throw error;
    }
    res.status(201).json({
      message: "Account created. Verify your email before signing in.",
      user: { id: user.id, email: user.email, displayName: user.displayName, emailVerified: false }
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    next(error);
  }
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid login details" });
      return;
    }
    const user = await User.findOne({ email: parsed.data.email.toLowerCase() }).select("+passwordHash");
    const valid = user ? await argon2.verify(user.passwordHash, parsed.data.password).catch(() => false) : false;
    if (!user || !valid) {
      res.status(401).json({ error: "Email or password is incorrect" });
      return;
    }
    if (user.status === "suspended") {
      res.status(403).json({ error: "This account is unavailable" });
      return;
    }
    if (!user.emailVerifiedAt || user.status !== "active") {
      res.status(403).json({ error: "Verify your email before signing in" });
      return;
    }
    const familyId = randomBytes(16).toString("hex");
    const refreshToken = await issueRefreshSession(user.id, familyId, req);
    res.json({
      accessToken: accessToken(user.id),
      refreshToken,
      tokenType: "Bearer",
      expiresIn: env.JWT_ACCESS_TTL,
      user: { id: user.id, email: user.email, displayName: user.displayName }
    });
  } catch (error) { next(error); }
});

authRouter.post("/verify-email", async (req, res, next) => {
  try {
    const parsed = tokenSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid or expired verification link" });
      return;
    }
    const record = await OneTimeToken.findOne({
      tokenHash: hashToken(parsed.data.token), purpose: "verify_email",
      usedAt: { $exists: false }, expiresAt: { $gt: new Date() }
    });
    if (!record) {
      res.status(400).json({ error: "Invalid or expired verification link" });
      return;
    }
    await User.updateOne({ _id: record.userId }, { $set: { emailVerifiedAt: new Date(), status: "active" } });
    record.usedAt = new Date();
    await record.save();
    await OneTimeToken.deleteMany({ userId: record.userId, purpose: "verify_email", _id: { $ne: record._id } });
    res.json({ message: "Email verified. You can now sign in." });
  } catch (error) { next(error); }
});

authRouter.post("/resend-verification", async (req, res, next) => {
  try {
    const email = z.string().email().safeParse(req.body?.email);
    if (!email.success) {
      res.status(200).json({ message: "If the account needs verification, an email will be sent." });
      return;
    }
    const user = await User.findOne({ email: email.data.toLowerCase(), status: "pending" });
    if (user) await sendVerification(user.id, user.email);
    res.json({ message: "If the account needs verification, an email will be sent." });
  } catch (error) { next(error); }
});

authRouter.post("/forgot-password", async (req, res, next) => {
  try {
    const email = z.string().email().safeParse(req.body?.email);
    if (email.success) {
      const user = await User.findOne({ email: email.data.toLowerCase(), status: "active" });
      if (user) {
        const token = await createOneTimeToken(user.id, "reset_password");
        const link = `${env.APP_URL.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(token)}`;
        await sendAccountEmail(user.email, "Reset your EYRA password",
          `<p>A password reset was requested for your EYRA account. This link expires in 24 hours.</p><p><a href="${link}">Reset password</a></p><p>If you did not request this, ignore this email.</p>`);
      }
    }
    res.json({ message: "If an account exists for that email, password reset instructions will be sent." });
  } catch (error) { next(error); }
});

authRouter.post("/reset-password", async (req, res, next) => {
  try {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid or expired reset link, or password does not meet requirements" });
      return;
    }
    const record = await OneTimeToken.findOne({
      tokenHash: hashToken(parsed.data.token), purpose: "reset_password",
      usedAt: { $exists: false }, expiresAt: { $gt: new Date() }
    });
    if (!record) {
      res.status(400).json({ error: "Invalid or expired reset link" });
      return;
    }
    const passwordHash = await argon2.hash(parsed.data.password, { type: argon2.argon2id });
    await User.updateOne({ _id: record.userId }, { $set: { passwordHash, passwordChangedAt: new Date() } });
    await RefreshSession.updateMany({ userId: record.userId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    record.usedAt = new Date();
    await record.save();
    await OneTimeToken.deleteMany({ userId: record.userId, purpose: "reset_password", _id: { $ne: record._id } });
    res.json({ message: "Password updated. Sign in again with your new password." });
  } catch (error) { next(error); }
});

authRouter.post("/refresh", async (req, res, next) => {
  try {
    const parsed = tokenSchema.safeParse({ token: req.body?.refreshToken });
    if (!parsed.success) {
      res.status(401).json({ error: "Invalid refresh token" });
      return;
    }
    const tokenHash = hashToken(parsed.data.token);
    const session = await RefreshSession.findOne({ tokenHash });
    if (!session) {
      res.status(401).json({ error: "Invalid refresh token" });
      return;
    }
    if (session.revokedAt) {
      await RefreshSession.updateMany({ familyId: session.familyId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
      res.status(401).json({ error: "Refresh token reuse detected. Sign in again." });
      return;
    }
    if (session.expiresAt <= new Date()) {
      session.revokedAt = new Date();
      await session.save();
      res.status(401).json({ error: "Refresh token expired" });
      return;
    }

    const replacement = newOpaqueToken();
    const replacementHash = hashToken(replacement);
    const claimed = await RefreshSession.findOneAndUpdate(
      { _id: session._id, revokedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
      { $set: { revokedAt: new Date(), replacedByHash: replacementHash } },
      { new: true }
    );
    if (!claimed) {
      await RefreshSession.updateMany({ familyId: session.familyId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
      res.status(401).json({ error: "Refresh token reuse detected. Sign in again." });
      return;
    }

    const user = await User.findById(session.userId);
    if (!user || user.status !== "active" || !user.emailVerifiedAt) {
      await RefreshSession.updateMany({ familyId: session.familyId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
      res.status(401).json({ error: "Account unavailable" });
      return;
    }
    await RefreshSession.create({
      userId: session.userId, familyId: session.familyId, tokenHash: replacementHash,
      expiresAt: expiresInDays(env.REFRESH_TOKEN_TTL_DAYS),
      userAgent: req.get("user-agent")?.slice(0, 300), ipAddress: req.ip
    });
    res.json({
      accessToken: accessToken(user.id), refreshToken: replacement,
      tokenType: "Bearer", expiresIn: env.JWT_ACCESS_TTL
    });
  } catch (error) { next(error); }
});

authRouter.post("/logout", async (req, res, next) => {
  try {
    const parsed = tokenSchema.safeParse({ token: req.body?.refreshToken });
    if (parsed.success) {
      await RefreshSession.updateOne(
        { tokenHash: hashToken(parsed.data.token), revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } }
      );
    }
    res.json({ message: "Signed out" });
  } catch (error) { next(error); }
});
