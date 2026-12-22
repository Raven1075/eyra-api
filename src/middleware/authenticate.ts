import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { env } from "../config/env.js";

type Claims = { sub: string; typ: "access" };

export const authenticate: RequestHandler = (req, res, next) => {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  try {
    const claims = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET, {
      issuer: "eyra-api",
      audience: "eyra-mobile",
      algorithms: ["HS256"]
    }) as Claims;
    if (claims.typ !== "access" || !mongoose.isValidObjectId(claims.sub)) {
      res.status(401).json({ error: "Invalid access token" });
      return;
    }
    req.auth = { userId: new mongoose.Types.ObjectId(claims.sub) };
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired access token" });
  }
};
