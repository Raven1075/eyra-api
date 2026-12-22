import { Router } from "express";
import { z } from "zod";
import { User } from "../models/User.js";
import { authenticate } from "../middleware/authenticate.js";

export const accountRouter = Router();
accountRouter.use(authenticate);

accountRouter.get("/me", async (req, res, next) => {
  try {
    const user = await User.findById(req.auth!.userId).select("email phone displayName emailVerifiedAt status createdAt");
    if (!user || user.status !== "active") {
      res.status(404).json({ error: "Account not found" });
      return;
    }
    res.json({
      user: {
        id: user.id, email: user.email, phone: user.phone,
        displayName: user.displayName, emailVerified: Boolean(user.emailVerifiedAt),
        createdAt: user.createdAt
      }
    });
  } catch (error) { next(error); }
});

accountRouter.patch("/me", async (req, res, next) => {
  try {
    const parsed = z.object({
      displayName: z.string().trim().min(2).max(80).optional(),
      phone: z.string().trim().min(7).max(25).optional()
    }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
      res.status(400).json({ error: "Provide valid profile fields to update" });
      return;
    }
    const user = await User.findOneAndUpdate(
      { _id: req.auth!.userId, status: "active" },
      { $set: parsed.data },
      { new: true, runValidators: true }
    ).select("email phone displayName emailVerifiedAt createdAt");
    if (!user) {
      res.status(404).json({ error: "Account not found" });
      return;
    }
    res.json({
      user: {
        id: user.id, email: user.email, phone: user.phone,
        displayName: user.displayName, emailVerified: Boolean(user.emailVerifiedAt),
        createdAt: user.createdAt
      }
    });
  } catch (error) { next(error); }
});
