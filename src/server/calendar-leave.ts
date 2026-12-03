import { and, between, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { calendarLeave, people } from "@/db/schema";
import { isoDay } from "@/lib/format";
import { createCalendarClient, type MakeCalendarClient, type OutOfOffice } from "./google-calendar";
import { mondayOf } from "./planning-calendar";
import { DAY_MS, weekdays } from "./planning-days";

/** Weeks each sync reads around this week: the sprints just closed, and past the bandwidth sheet's 12 weeks ahead. */
const WEEKS_BACK = 4;
const WEEKS_AHEAD = 16;
// ponytail: one working day for everyone, in India. Per-person hours if anyone works another shift.
const DAY_START = "09:00";
const DAY_END = "18:00";
/** Out of office for more than this much of the working day counts as a full day, less as a half. */
const HALF_DAY_HOURS = 4;

const HOUR_MS = 3_600_000;
const at = (day: string, time: string) => Date.parse(`${day}T${time}:00+05:30`);
const addDays = (day: string, n: number) => isoDay(new Date(Date.parse(`${day}T12:00:00+05:30`) + n * DAY_MS));

/**
 * The weekdays from `from` to `to` (YYYY-MM-DD, inclusive) that Out of office events take, as 1 or 0.5 days.
 * An all-day event takes each of its weekdays in full. A timed one takes a weekday in full when it covers more
 * than half of the working day there, in India, and a half day when it covers less; overnight hours count for none.
 * Overlapping events count a day once.
 */
export function awayDays(events: OutOfOffice[], from: string, to: string) {
  const days = new Map<string, number>();
  const take = (day: string, n: number) => {
    if (day >= from && day <= to && n > (days.get(day) ?? 0)) days.set(day, n);
  };
  for (const { start, end } of events) {
    if (start.date && end.date) {
      for (const day of weekdays(start.date, addDays(end.date, -1))) take(day, 1);
    } else if (start.dateTime && end.dateTime) {
      const [s, e] = [Date.parse(start.dateTime), Date.parse(end.dateTime)];
      for (const day of weekdays(isoDay(new Date(s)), isoDay(new Date(e)))) {
        const hours = (Math.min(e, at(day, DAY_END)) - Math.max(s, at(day, DAY_START))) / HOUR_MS;
        if (hours > 0) take(day, hours > HALF_DAY_HOURS ? 1 : 0.5);
      }
    }
  }
  return days;
}

/**
 * Replaces everyone's Calendar leave around this week with their Out of office events now. Returns why it could
 * not, or null when it did or Calendar is not set up. Someone whose calendar fails to read keeps their last days.
 */
export async function syncCalendarLeave(make: MakeCalendarClient = createCalendarClient): Promise<string | null> {
  const calendar = make();
  if (!calendar) return null;

  const monday = mondayOf(isoDay(new Date()));
  const from = addDays(monday, -7 * WEEKS_BACK);
  const to = addDays(monday, 7 * WEEKS_AHEAD - 1);
  const who = (
    await db
      .select({ id: people.id, email: people.email })
      .from(people)
      .where(and(eq(people.active, true), isNotNull(people.email)))
  ).map((p) => ({ ...p, email: p.email! }));

  const read = await Promise.allSettled(
    who.map((p) => calendar.outOfOffice(p.email, new Date(at(from, "00:00")), new Date(at(addDays(to, 1), "00:00")))),
  );
  const done = who.flatMap((p, i) => {
    const r = read[i];
    return r.status === "fulfilled" ? [{ id: p.id, days: awayDays(r.value, from, to) }] : [];
  });
  const failed = read.flatMap((r) => (r.status === "rejected" ? [String(r.reason?.message ?? r.reason)] : []));

  if (done.length)
    await db.transaction(async (tx) => {
      await tx.delete(calendarLeave).where(
        and(
          inArray(
            calendarLeave.personId,
            done.map((p) => p.id),
          ),
          between(calendarLeave.day, from, to),
        ),
      );
      const rows = done.flatMap((p) => [...p.days].map(([day, days]) => ({ personId: p.id, day, days })));
      if (rows.length) await tx.insert(calendarLeave).values(rows);
    });

  // ponytail: one unreadable calendar (a suspended account, say) is logged, not raised; all of them failing means
  // the key or the delegation is wrong, which the admin has to fix.
  if (failed.length && !done.length) return failed[0];
  if (failed.length) console.warn(`Google Calendar: ${failed.length} of ${who.length} calendars unread`, failed);
  return null;
}
