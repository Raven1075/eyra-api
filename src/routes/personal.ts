import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { requireWorkspace } from "../middleware/workspaceAccess.js";
import { requirePersonalWorkspace } from "../middleware/personalWorkspace.js";
import { PersonalProject } from "../models/PersonalProject.js";
import { PersonalTask } from "../models/PersonalTask.js";
import { PersonalEvent } from "../models/PersonalEvent.js";
import { PersonalReminder } from "../models/PersonalReminder.js";
import { PersonalNote } from "../models/PersonalNote.js";
import { PersonalRoutine } from "../models/PersonalRoutine.js";

export const personalRouter = Router();
personalRouter.use(authenticate, requireWorkspace, requirePersonalWorkspace);

const id = (value: string): boolean => mongoose.isValidObjectId(value);
const date = z.coerce.date();
const projectInput = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().max(5000).optional(),
  status: z.enum(["active", "on_hold", "completed", "archived"]).optional(),
  color: z.string().max(24).optional(),
  startAt: date.optional(),
  dueAt: date.optional()
}).strict();
const taskInput = z.object({
  projectId: z.string().refine(id).nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000).optional(),
  status: z.enum(["todo", "in_progress", "completed", "cancelled"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  dueAt: date.nullable().optional(),
  startAt: date.nullable().optional(),
  reminderAt: date.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  checklist: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    completedAt: date.optional()
  }).strict()).max(100).optional(),
  sortOrder: z.number().finite().optional()
}).strict();
const eventInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000).optional(),
  startsAt: date,
  endsAt: date,
  allDay: z.boolean().optional(),
  location: z.string().max(300).optional(),
  timezone: z.string().max(80).optional(),
  color: z.string().max(24).optional()
}).strict();
const reminderInput = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(2000).optional(),
  remindAt: date,
  status: z.enum(["scheduled", "completed", "dismissed"]).optional()
}).strict();
const noteInput = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(100000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional()
}).strict();
const routineInput = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().max(3000).optional(),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  timeOfDay: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  timezone: z.string().max(80).optional(),
  startsAt: date,
  endsAt: date.optional(),
  isActive: z.boolean().optional()
}).strict();

function sendError(res: import("express").Response, status: number, error: string): void {
  res.status(status).json({ error });
}

personalRouter.get("/projects", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (typeof req.query.status === "string") filter.status = req.query.status;
    const projects = await PersonalProject.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
    res.json({ projects });
  } catch (error) { next(error); }
});
personalRouter.post("/projects", async (req, res, next) => {
  try {
    const parsed = projectInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid project", details: parsed.error.flatten() }); return; }
    const project = await PersonalProject.create({ ...parsed.data, workspaceId: req.auth!.workspaceId });
    res.status(201).json({ project });
  } catch (error) { next(error); }
});
personalRouter.patch("/projects/:projectId", async (req, res, next) => {
  try {
    if (!id(req.params.projectId)) { sendError(res, 400, "Invalid project ID"); return; }
    const parsed = projectInput.partial().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) { sendError(res, 400, "Provide valid project fields"); return; }
    const project = await PersonalProject.findOneAndUpdate(
      { _id: req.params.projectId, workspaceId: req.auth!.workspaceId },
      { $set: parsed.data }, { new: true, runValidators: true }
    ).lean();
    if (!project) { sendError(res, 404, "Project not found"); return; }
    res.json({ project });
  } catch (error) { next(error); }
});
personalRouter.delete("/projects/:projectId", async (req, res, next) => {
  try {
    if (!id(req.params.projectId)) { sendError(res, 400, "Invalid project ID"); return; }
    const project = await PersonalProject.findOneAndUpdate(
      { _id: req.params.projectId, workspaceId: req.auth!.workspaceId },
      { $set: { status: "archived" } }, { new: true }
    ).lean();
    if (!project) { sendError(res, 404, "Project not found"); return; }
    res.json({ project, message: "Project archived; linked tasks were preserved" });
  } catch (error) { next(error); }
});

personalRouter.get("/tasks", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (typeof req.query.status === "string") filter.status = req.query.status;
    if (typeof req.query.priority === "string") filter.priority = req.query.priority;
    if (typeof req.query.projectId === "string" && id(req.query.projectId)) filter.projectId = req.query.projectId;
    if (req.query.dueBefore) filter.dueAt = { $lte: new Date(String(req.query.dueBefore)) };
    if (req.query.dueAfter) filter.dueAt = { ...(filter.dueAt as object ?? {}), $gte: new Date(String(req.query.dueAfter)) };
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const [tasks, total] = await Promise.all([
      PersonalTask.find(filter).sort({ dueAt: 1, sortOrder: 1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      PersonalTask.countDocuments(filter)
    ]);
    res.json({ tasks, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});
personalRouter.post("/tasks", async (req, res, next) => {
  try {
    const parsed = taskInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid task", details: parsed.error.flatten() }); return; }
    if (parsed.data.projectId) {
      const project = await PersonalProject.exists({ _id: parsed.data.projectId, workspaceId: req.auth!.workspaceId, status: { $ne: "archived" } });
      if (!project) { sendError(res, 404, "Project not found"); return; }
    }
    const task = await PersonalTask.create({
      ...parsed.data, workspaceId: req.auth!.workspaceId,
      ...(parsed.data.status === "completed" ? { completedAt: new Date() } : {})
    });
    res.status(201).json({ task });
  } catch (error) { next(error); }
});
personalRouter.patch("/tasks/:taskId", async (req, res, next) => {
  try {
    if (!id(req.params.taskId)) { sendError(res, 400, "Invalid task ID"); return; }
    const parsed = taskInput.partial().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) { sendError(res, 400, "Provide valid task fields"); return; }
    if (parsed.data.projectId) {
      const project = await PersonalProject.exists({ _id: parsed.data.projectId, workspaceId: req.auth!.workspaceId, status: { $ne: "archived" } });
      if (!project) { sendError(res, 404, "Project not found"); return; }
    }
    const update: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.status === "completed") update.completedAt = new Date();
    if (parsed.data.status && parsed.data.status !== "completed") update.completedAt = null;
    const task = await PersonalTask.findOneAndUpdate(
      { _id: req.params.taskId, workspaceId: req.auth!.workspaceId },
      { $set: update }, { new: true, runValidators: true }
    ).lean();
    if (!task) { sendError(res, 404, "Task not found"); return; }
    if (task.generatedFromRoutineId) {
      const latestCompleted = parsed.data.status === "completed"
        ? task.completedAt
        : await PersonalTask.findOne({ generatedFromRoutineId: task.generatedFromRoutineId, workspaceId: req.auth!.workspaceId, status: "completed", _id: { $ne: task._id } }).sort({ completedAt: -1 }).select({ completedAt: 1 }).lean();
      await PersonalRoutine.updateOne(
        { _id: task.generatedFromRoutineId, workspaceId: req.auth!.workspaceId },
        { $set: { lastCompletedAt: latestCompleted && "completedAt" in latestCompleted ? latestCompleted.completedAt : null } }
      );
    }
    res.json({ task });
  } catch (error) { next(error); }
});
personalRouter.delete("/tasks/:taskId", async (req, res, next) => {
  try {
    if (!id(req.params.taskId)) { sendError(res, 400, "Invalid task ID"); return; }
    const task = await PersonalTask.findOneAndDelete({ _id: req.params.taskId, workspaceId: req.auth!.workspaceId }).lean();
    if (!task) { sendError(res, 404, "Task not found"); return; }
    res.json({ message: "Task deleted" });
  } catch (error) { next(error); }
});

personalRouter.get("/events", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (req.query.from || req.query.to) filter.startsAt = {
      ...(req.query.from ? { $gte: new Date(String(req.query.from)) } : {}),
      ...(req.query.to ? { $lte: new Date(String(req.query.to)) } : {})
    };
    const events = await PersonalEvent.find(filter).sort({ startsAt: 1 }).limit(500).lean();
    res.json({ events });
  } catch (error) { next(error); }
});
personalRouter.post("/events", async (req, res, next) => {
  try {
    const parsed = eventInput.safeParse(req.body);
    if (!parsed.success || parsed.data.endsAt <= parsed.data.startsAt) { sendError(res, 400, "Invalid event or end time must follow start time"); return; }
    const event = await PersonalEvent.create({ ...parsed.data, workspaceId: req.auth!.workspaceId });
    res.status(201).json({ event });
  } catch (error) { next(error); }
});
personalRouter.patch("/events/:eventId", async (req, res, next) => {
  try {
    if (!id(req.params.eventId)) { sendError(res, 400, "Invalid event ID"); return; }
    const parsed = eventInput.partial().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) { sendError(res, 400, "Provide valid event fields"); return; }
    const existing = await PersonalEvent.findOne({ _id: req.params.eventId, workspaceId: req.auth!.workspaceId }).lean();
    if (!existing) { sendError(res, 404, "Event not found"); return; }
    const startsAt = parsed.data.startsAt ?? existing.startsAt;
    const endsAt = parsed.data.endsAt ?? existing.endsAt;
    if (endsAt <= startsAt) { sendError(res, 400, "Event end time must follow start time"); return; }
    const event = await PersonalEvent.findByIdAndUpdate(req.params.eventId, { $set: parsed.data }, { new: true, runValidators: true }).lean();
    res.json({ event });
  } catch (error) { next(error); }
});
personalRouter.delete("/events/:eventId", async (req, res, next) => {
  try {
    if (!id(req.params.eventId)) { sendError(res, 400, "Invalid event ID"); return; }
    const event = await PersonalEvent.findOneAndDelete({ _id: req.params.eventId, workspaceId: req.auth!.workspaceId }).lean();
    if (!event) { sendError(res, 404, "Event not found"); return; }
    res.json({ message: "Event deleted" });
  } catch (error) { next(error); }
});

personalRouter.get("/reminders", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (typeof req.query.status === "string") filter.status = req.query.status;
    const reminders = await PersonalReminder.find(filter).sort({ remindAt: 1 }).limit(300).lean();
    res.json({ reminders });
  } catch (error) { next(error); }
});
personalRouter.post("/reminders", async (req, res, next) => {
  try {
    const parsed = reminderInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid reminder", details: parsed.error.flatten() }); return; }
    const reminder = await PersonalReminder.create({
      ...parsed.data, workspaceId: req.auth!.workspaceId,
      ...(parsed.data.status === "completed" ? { completedAt: new Date() } : {})
    });
    res.status(201).json({ reminder });
  } catch (error) { next(error); }
});
personalRouter.patch("/reminders/:reminderId", async (req, res, next) => {
  try {
    if (!id(req.params.reminderId)) { sendError(res, 400, "Invalid reminder ID"); return; }
    const parsed = reminderInput.partial().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) { sendError(res, 400, "Provide valid reminder fields"); return; }
    const update: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.status === "completed") update.completedAt = new Date();
    if (parsed.data.status === "scheduled") update.completedAt = null;
    const resetDelivery = parsed.data.status === "scheduled" || parsed.data.remindAt !== undefined;
    const reminder = await PersonalReminder.findOneAndUpdate(
      { _id: req.params.reminderId, workspaceId: req.auth!.workspaceId },
      {
        $set: update,
        ...(resetDelivery ? { $unset: { notifiedAt: 1 } } : {})
      }, { new: true, runValidators: true }
    ).lean();
    if (!reminder) { sendError(res, 404, "Reminder not found"); return; }
    res.json({ reminder });
  } catch (error) { next(error); }
});

personalRouter.get("/notes", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (req.query.archived === "true") filter.archivedAt = { $exists: true };
    else filter.archivedAt = { $exists: false };
    const notes = await PersonalNote.find(filter).sort({ pinnedAt: -1, updatedAt: -1 }).limit(300).lean();
    res.json({ notes });
  } catch (error) { next(error); }
});
personalRouter.post("/notes", async (req, res, next) => {
  try {
    const parsed = noteInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid note", details: parsed.error.flatten() }); return; }
    const note = await PersonalNote.create({ ...parsed.data, workspaceId: req.auth!.workspaceId });
    res.status(201).json({ note });
  } catch (error) { next(error); }
});
personalRouter.patch("/notes/:noteId", async (req, res, next) => {
  try {
    if (!id(req.params.noteId)) { sendError(res, 400, "Invalid note ID"); return; }
    const parsed = noteInput.partial().extend({ pinned: z.boolean().optional(), archived: z.boolean().optional() }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) { sendError(res, 400, "Provide valid note fields"); return; }
    const { pinned, archived, ...fields } = parsed.data;
    const update: Record<string, unknown> = { ...fields };
    if (pinned !== undefined) update.pinnedAt = pinned ? new Date() : null;
    if (archived !== undefined) update.archivedAt = archived ? new Date() : null;
    const note = await PersonalNote.findOneAndUpdate(
      { _id: req.params.noteId, workspaceId: req.auth!.workspaceId },
      { $set: update }, { new: true, runValidators: true }
    ).lean();
    if (!note) { sendError(res, 404, "Note not found"); return; }
    res.json({ note });
  } catch (error) { next(error); }
});
personalRouter.delete("/notes/:noteId", async (req, res, next) => {
  try {
    if (!id(req.params.noteId)) { sendError(res, 400, "Invalid note ID"); return; }
    const note = await PersonalNote.findOneAndDelete({ _id: req.params.noteId, workspaceId: req.auth!.workspaceId }).lean();
    if (!note) { sendError(res, 404, "Note not found"); return; }
    res.json({ message: "Note deleted" });
  } catch (error) { next(error); }
});

personalRouter.get("/routines", async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { workspaceId: req.auth!.workspaceId };
    if (req.query.active === "true") filter.isActive = true;
    if (req.query.active === "false") filter.isActive = false;
    const routines = await PersonalRoutine.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ routines });
  } catch (error) { next(error); }
});
personalRouter.get("/routines/analytics/summary", async (req, res, next) => {
  try {
    const routines = await PersonalRoutine.find({ workspaceId: req.auth!.workspaceId }).sort({ createdAt: -1 }).limit(200).lean();
    const now = new Date();
    const results = await Promise.all(routines.map(async routine => {
      const timezone = routine.timezone || "Africa/Nairobi";
      const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
      const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
      const todayKey = get("year") + "-" + get("month") + "-" + get("day");
      const localTime = get("hour") + ":" + get("minute");
      const today = new Date(todayKey + "T00:00:00.000Z");
      const start = new Date(today); start.setUTCDate(start.getUTCDate() - 89);
      const startKey = start.toISOString().slice(0, 10);
      const startsKey = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(routine.startsAt));
      const endsKey = routine.endsAt ? new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(routine.endsAt)) : null;
      const expected: string[] = [];
      for (let cursor = new Date(start); cursor <= today; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
        const key = cursor.toISOString().slice(0, 10);
        if (key < startsKey || (endsKey && key > endsKey)) continue;
        const weekday = cursor.getUTCDay();
        const day = cursor.getUTCDate();
        if (routine.frequency === "weekly" && !(routine.daysOfWeek ?? []).includes(weekday)) continue;
        if (routine.frequency === "monthly" && routine.dayOfMonth !== day) continue;
        if (key === todayKey && routine.timeOfDay && localTime < routine.timeOfDay) continue;
        expected.push(key);
      }
      const tasks = await PersonalTask.find({ workspaceId: req.auth!.workspaceId, generatedFromRoutineId: routine._id, routineOccurrenceKey: { $gte: startKey, $lte: todayKey } }).select({ routineOccurrenceKey: 1, status: 1 }).lean();
      const completed = new Set(tasks.filter(task => task.status === "completed").map(task => task.routineOccurrenceKey));
      const last30 = expected.filter(key => key >= new Date(today.getTime() - 29 * 86400000).toISOString().slice(0, 10));
      let currentStreak = 0;
      for (let i = expected.length - 1; i >= 0; i--) {
        if (!completed.has(expected[i])) break;
        currentStreak++;
      }
      let bestStreak = 0, run = 0;
      for (const key of expected) { if (completed.has(key)) { run++; bestStreak = Math.max(bestStreak, run); } else run = 0; }
      const completed30 = last30.filter(key => completed.has(key)).length;
      return { routineId: String(routine._id), title: routine.title, frequency: routine.frequency, isActive: routine.isActive, scheduled30: last30.length, completed30, completionRate30: last30.length ? Math.round(completed30 / last30.length * 100) : 0, currentStreak, bestStreak90: bestStreak };
    }));
    res.json({ analytics: results, periodDays: 30, streakWindowDays: 90 });
  } catch (error) { next(error); }
});
personalRouter.post("/routines", async (req, res, next) => {
  try {
    const parsed = routineInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid routine", details: parsed.error.flatten() }); return; }
    if (parsed.data.endsAt && parsed.data.endsAt < parsed.data.startsAt) { sendError(res, 400, "Routine end date must follow start date"); return; }
    if (parsed.data.frequency === "weekly" && !parsed.data.daysOfWeek?.length) { sendError(res, 400, "Weekly routines require at least one weekday"); return; }
    if (parsed.data.frequency === "monthly" && !parsed.data.dayOfMonth) { sendError(res, 400, "Monthly routines require a day of month"); return; }
    const routine = await PersonalRoutine.create({ ...parsed.data, workspaceId: req.auth!.workspaceId });
    res.status(201).json({ routine });
  } catch (error) { next(error); }
});
personalRouter.patch("/routines/:routineId", async (req, res, next) => {
  try {
    if (!id(req.params.routineId)) { sendError(res, 400, "Invalid routine ID"); return; }
    const parsed = routineInput.partial().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) { sendError(res, 400, "Provide valid routine fields"); return; }
    const existing = await PersonalRoutine.findOne({ _id: req.params.routineId, workspaceId: req.auth!.workspaceId }).lean();
    if (!existing) { sendError(res, 404, "Routine not found"); return; }
    const frequency = parsed.data.frequency ?? existing.frequency;
    const days = parsed.data.daysOfWeek ?? existing.daysOfWeek;
    const day = parsed.data.dayOfMonth ?? existing.dayOfMonth;
    if (frequency === "weekly" && !days?.length) { sendError(res, 400, "Weekly routines require at least one weekday"); return; }
    if (frequency === "monthly" && !day) { sendError(res, 400, "Monthly routines require a day of month"); return; }
    const routine = await PersonalRoutine.findByIdAndUpdate(req.params.routineId, { $set: parsed.data }, { new: true, runValidators: true }).lean();
    res.json({ routine });
  } catch (error) { next(error); }
});
personalRouter.get("/routines/:routineId/history", async (req, res, next) => {
  try {
    if (!id(req.params.routineId)) { sendError(res, 400, "Invalid routine ID"); return; }
    const routine = await PersonalRoutine.findOne({ _id: req.params.routineId, workspaceId: req.auth!.workspaceId }).select({ _id: 1 }).lean();
    if (!routine) { sendError(res, 404, "Routine not found"); return; }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const filter = { workspaceId: req.auth!.workspaceId, generatedFromRoutineId: routine._id };
    const [tasks, total, completed] = await Promise.all([
      PersonalTask.find(filter).sort({ routineOccurrenceKey: -1 }).skip((page - 1) * limit).limit(limit).select({ title: 1, status: 1, dueAt: 1, completedAt: 1, routineOccurrenceKey: 1 }).lean(),
      PersonalTask.countDocuments(filter),
      PersonalTask.countDocuments({ ...filter, status: "completed" })
    ]);
    res.json({ entries: tasks, summary: { total, completed, pending: total - completed }, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
});
personalRouter.post("/routines/:routineId/complete", async (req, res, next) => {
  try {
    if (!id(req.params.routineId)) { sendError(res, 400, "Invalid routine ID"); return; }
    const routine = await PersonalRoutine.findOne({ _id: req.params.routineId, workspaceId: req.auth!.workspaceId, isActive: true }).lean();
    if (!routine) { sendError(res, 404, "Active routine not found"); return; }
    const timezone = routine.timezone || "Africa/Nairobi";
    let occurrenceKey: string;
    try {
      const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
      const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
      occurrenceKey = get("year") + "-" + get("month") + "-" + get("day");
    } catch { sendError(res, 400, "Routine timezone is invalid"); return; }
    const now = new Date();
    const task = await PersonalTask.findOneAndUpdate(
      { workspaceId: req.auth!.workspaceId, generatedFromRoutineId: routine._id, routineOccurrenceKey: occurrenceKey },
      { $set: { title: routine.title, description: routine.description || "", status: "completed", completedAt: now, dueAt: now } },
      { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
    ).lean();
    const updatedRoutine = await PersonalRoutine.findOneAndUpdate(
      { _id: routine._id, workspaceId: req.auth!.workspaceId },
      { $set: { lastCompletedAt: now } }, { new: true }
    ).lean();
    res.json({ routine: updatedRoutine, task, message: "Routine completion recorded" });
  } catch (error) { next(error); }
});

personalRouter.delete("/routines/:routineId", async (req, res, next) => {
  try {
    if (!id(req.params.routineId)) { sendError(res, 400, "Invalid routine ID"); return; }
    const routine = await PersonalRoutine.findOneAndUpdate(
      { _id: req.params.routineId, workspaceId: req.auth!.workspaceId },
      { $set: { isActive: false } }, { new: true }
    ).lean();
    if (!routine) { sendError(res, 404, "Routine not found"); return; }
    res.json({ routine, message: "Routine paused" });
  } catch (error) { next(error); }
});

export default personalRouter;
