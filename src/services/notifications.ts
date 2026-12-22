import type { ClientSession, Types } from "mongoose";
import { Notification } from "../models/Notification.js";
import { NotificationPreference } from "../models/NotificationPreference.js";
import { WorkspaceMembership } from "../models/WorkspaceMembership.js";

type Category = "orders" | "payments" | "inventory" | "delivery" | "workspace" | "personal";
type NotificationInput = {
  workspaceId: Types.ObjectId;
  category: Category;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  excludeUserId?: Types.ObjectId;
  session?: ClientSession;
};

export async function notifyWorkspace(input: NotificationInput): Promise<void> {
  const members = await WorkspaceMembership.find({
    workspaceId: input.workspaceId, status: "active",
    ...(input.excludeUserId ? { userId: { $ne: input.excludeUserId } } : {})
  }).select("userId role permissions").session(input.session ?? null).lean();
  if (!members.length) return;
  const preferences = await NotificationPreference.find({
    workspaceId: input.workspaceId, userId: { $in: members.map(member => member.userId) }
  }).session(input.session ?? null).lean();
  const preferenceByUser = new Map(preferences.map(item => [item.userId.toString(), item]));
  const recipients = members.filter(member => {
    const pref = preferenceByUser.get(member.userId.toString());
    return pref?.categories?.[input.category] !== false;
  });
  if (!recipients.length) return;
  await Notification.create(recipients.map(member => ({
    workspaceId: input.workspaceId,
    userId: member.userId,
    category: input.category,
    type: input.type,
    title: input.title,
    body: input.body,
    data: input.data ?? {}
  })), input.session ? { session: input.session } : undefined);
}
