import { PersonalReminder } from "../models/PersonalReminder.js";
import { Workspace } from "../models/Workspace.js";
import { Notification } from "../models/Notification.js";
import { NotificationPreference } from "../models/NotificationPreference.js";

export async function deliverDuePersonalReminders(now = new Date()): Promise<number> {
  const due = await PersonalReminder.find({
    status: "scheduled",
    remindAt: { $lte: now },
    notifiedAt: { $exists: false }
  }).sort({ remindAt: 1 }).limit(200).lean();

  let delivered = 0;
  for (const reminder of due) {
    const claimed = await PersonalReminder.findOneAndUpdate(
      { _id: reminder._id, status: "scheduled", remindAt: { $lte: now }, notifiedAt: { $exists: false } },
      { $set: { notifiedAt: now } },
      { new: true }
    ).lean();
    if (!claimed) continue;

    try {
      const workspace = await Workspace.findById(reminder.workspaceId).select({ ownerUserId: 1 }).lean();
      if (!workspace) continue;
      const preferences = await NotificationPreference.findOne({
        userId: workspace.ownerUserId,
        workspaceId: reminder.workspaceId
      }).select({ "categories.personal": 1 }).lean();
      if (preferences?.categories?.personal === false) continue;

      await Notification.updateOne(
        { sourceKey: "personal-reminder:" + String(reminder._id) },
        { $setOnInsert: {
          workspaceId: reminder.workspaceId,
          userId: workspace.ownerUserId,
          category: "personal",
          type: "personal_reminder_due",
          title: reminder.title,
          body: reminder.body || "Your reminder is due.",
          data: { reminderId: String(reminder._id), remindAt: reminder.remindAt },
          sourceKey: "personal-reminder:" + String(reminder._id)
        } },
        { upsert: true }
      );
      delivered += 1;
    } catch (error) {
      await PersonalReminder.updateOne(
        { _id: reminder._id, notifiedAt: now },
        { $unset: { notifiedAt: 1 } }
      );
      throw error;
    }
  }
  return delivered;
}
