import type { Types } from "mongoose";

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: Types.ObjectId; workspaceId?: Types.ObjectId };
      membership?: {
        role: "owner" | "admin" | "manager" | "staff" | "viewer";
        permissions: string[];
      };
    }
  }
}
export {};
