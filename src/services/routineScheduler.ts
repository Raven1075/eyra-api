import { PersonalRoutine } from "../models/PersonalRoutine.js";
import { PersonalTask } from "../models/PersonalTask.js";

type LocalParts = { weekday: number; time: string; dateKey: string };

function localParts(date: Date, timezone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return {
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
    time: get("hour") + ":" + get("minute"),
    dateKey: get("year") + "-" + get("month") + "-" + get("day")
  };
}

function localDateKey(date: Date, timezone: string): string {
  return localParts(date, timezone).dateKey;
}

export async function generateDueRoutineTasks(now = new Date()): Promise<number> {
  const routines = await PersonalRoutine.find({
    isActive: true,
    timeOfDay: { $exists: true, $ne: "" }
  }).limit(5000).lean();
  let created = 0;

  for (const routine of routines) {
    const timezone = routine.timezone || "Africa/Nairobi";
    let today: LocalParts;
    let startsOn: string;
    let endsOn: string | null = null;
    try {
      today = localParts(now, timezone);
      startsOn = localDateKey(new Date(routine.startsAt), timezone);
      if (routine.endsAt) endsOn = localDateKey(new Date(routine.endsAt), timezone);
    } catch {
      console.warn("Skipping routine with invalid timezone", String(routine._id));
      continue;
    }

    if (today.dateKey < startsOn || (endsOn && today.dateKey > endsOn) || today.time < routine.timeOfDay!) continue;
    if (routine.frequency === "weekly" && !(routine.daysOfWeek ?? []).includes(today.weekday)) continue;
    if (routine.frequency === "monthly" && routine.dayOfMonth !== Number(today.dateKey.slice(-2))) continue;

    try {
      await PersonalTask.create({
        workspaceId: routine.workspaceId,
        title: routine.title,
        description: routine.description || "",
        status: "todo",
        priority: "normal",
        dueAt: now,
        generatedFromRoutineId: routine._id,
        routineOccurrenceKey: today.dateKey
      });
      await PersonalRoutine.updateOne(
        { _id: routine._id, workspaceId: routine.workspaceId },
        { $set: { lastGeneratedAt: now } }
      );
      created += 1;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  return created;
}
