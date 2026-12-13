import { db } from "@/db";
import { jiraSettings, sprints, type Skill } from "@/db/schema";
import { day, isoDay } from "@/lib/format";
import { getCapacitySheet } from "./capacity";
import { mondayOf, planWeeks } from "./planning";
import { DAY_MS } from "./planning-days";
import { getPodPage, listPods, type PodPage } from "./pods";
import { getSprintView } from "./sprints";

export type Bandwidth = Awaited<ReturnType<typeof getBandwidth>>;

/** Weeks the bandwidth sheet shows: six sprints. */
export const BANDWIDTH_WEEKS = 12;

/** The Monday to start from: the week of the day asked for when it is YYYY-MM-DD, else this week in India. */
export const bandwidthFrom = (requested?: string) =>
  mondayOf(
    requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && !isNaN(Date.parse(requested))
      ? requested
      : isoDay(new Date()),
  );

/**
 * Who works on what, week by week, for product: every pod's people against the sprints over `BANDWIDTH_WEEKS`
 * weeks from the Monday `from`. Each person's sprint is the epics of the tickets they own in it, and their days
 * booked against their plannable days.
 */
export async function getBandwidth(from: string) {
  const [all, [settings], pages] = await Promise.all([
    db.select().from(sprints),
    db.select({ site: jiraSettings.site }).from(jiraSettings),
    Promise.all((await listPods()).map((p) => getPodPage(p.slug))),
  ]);
  const pods = pages.filter((p): p is PodPage => p !== null);
  const runs = planWeeks(from, BANDWIDTH_WEEKS, all);
  const shown = all.filter((s) => runs.some((r) => r.sprint?.id === s.id));

  // Per pod, per sprint id, per person id: their load.
  const loads = await Promise.all(
    pods.map(async (page) => {
      const bySprint = await Promise.all(
        shown.map(async (sprint) => {
          const view = await getSprintView(page.pod.id, String(sprint.id));
          const { load } = await getCapacitySheet(page, sprint, view.tickets);
          return { sprint, tickets: view.tickets, people: new Map(load.people.map((p) => [p.id, p])) };
        }),
      );
      return bySprint;
    }),
  );
  const site = settings?.site ?? null;
  // One per run of weeks, null where there is no sprint: a person's sprint over the pods `at`.
  const sprintsOf = (id: number, at: number[]) =>
    runs.map((r) => {
      const mine = r.sprint
        ? at.flatMap((i) => loads[i].find((l) => l.sprint.id === r.sprint!.id)?.people.get(id) ?? [])
        : [];
      return mine.length ? cell(merge(mine), site) : null;
    });
  const row = (m: { id: number; name: string }, at: number[]) => {
    const sprints = sprintsOf(m.id, at);
    return { id: m.id, name: m.name, sprints, spans: spansOf(sprints) };
  };

  // Everyone once, in their role, with all of their pods' work and days: someone in two pods is whole here.
  const everyone = new Map<number, { member: PodPage["members"][number]; at: number[] }>();
  pods.forEach((page, i) =>
    page.members.forEach((m) => {
      const seen = everyone.get(m.id) ?? { member: m, at: [] };
      seen.at.push(i);
      everyone.set(m.id, seen);
    }),
  );
  const people = [...everyone.values()].sort((a, b) => a.member.name.localeCompare(b.member.name, "en"));

  // Each Jira account's person, to put a ticket's owners in their role's column.
  const byAccount = new Map(
    people.flatMap(({ member, at }) =>
      member.jiraAccountId ? [[member.jiraAccountId, { member, pods: at.map((i) => pods[i].pod.slug) }] as const] : [],
    ),
  );
  const tickets = shown
    .toSorted((a, b) => runs.findIndex((r) => r.sprint?.id === a.id) - runs.findIndex((r) => r.sprint?.id === b.id))
    .map((sprint) => ({
      sprint: { id: sprint.id, name: sprint.name },
      tickets: pods.flatMap((page, i) =>
        loads[i]
          .find((l) => l.sprint.id === sprint.id)!
          .tickets.map((t) => ({
            ...t,
            pod: { name: page.pod.name, slug: page.pod.slug, pm: page.pod.pmName },
            devs: devsOf(t.owners),
          })),
      ),
    }));
  function devsOf(owners: { accountId: string; displayName: string }[]) {
    const devs: Record<TicketRole, Dev[]> = { fe: [], be: [], mobile: [], other: [] };
    for (const o of owners) {
      const known = byAccount.get(o.accountId);
      const role = known ? roleOf(known.member) : null;
      const column = role === "Frontend" ? "fe" : role === "Backend" ? "be" : role === "Mobile" ? "mobile" : "other";
      devs[column].push({ id: known?.member.id ?? null, name: known?.member.name ?? o.displayName });
    }
    return devs;
  }

  return {
    from,
    weeks: runs,
    tickets,
    pods: pods.map((page, i) => ({
      name: page.pod.name,
      slug: page.pod.slug,
      pm: page.pod.pmName,
      people: page.members.map((m) => row(m, [i])),
    })),
    roles: ROLES.map((role) => ({
      name: role,
      people: people
        .filter(({ member }) => roleOf(member) === role)
        .map(({ member, at }) => ({ ...row(member, at), pods: at.map((i) => pods[i].pod.name) })),
    })).filter((r) => r.people.length > 0),
  };
}

/** A ticket owner: their person here, or only their Jira name when they are not in a pod. */
type Dev = { id: number | null; name: string };
/** The tickets view's columns: FE, BE and Mobile devs, and anyone else on the ticket (Data, AI, DevOps, or not in a pod). */
type TicketRole = "fe" | "be" | "mobile" | "other";

/** The bandwidth sheet's role groups, in order. Mobile is FE by skill; the rest follow the main skill. */
export const ROLES = ["Frontend", "Backend", "Mobile", "Data", "AI", "DevOps"] as const;
export type Role = (typeof ROLES)[number];
export const roleOf = (p: { mainSkill: Skill; mobile: boolean }): Role =>
  p.mobile ? "Mobile" : p.mainSkill === "FE" ? "Frontend" : p.mainSkill === "BE" ? "Backend" : p.mainSkill;

/** One person's load from each of their pods as one: their tickets once, their items, and their days added up. */
function merge([first, ...rest]: Person[]): Person {
  if (!rest.length) return first;
  const all = [first, ...rest];
  return {
    ...first,
    tickets: [...new Map(all.flatMap((p) => p.tickets).map((t) => [t.key, t])).values()],
    items: all.flatMap((p) => p.items),
    calendarDays: all.reduce((n, p) => n + p.calendarDays, 0),
    capacity: all.reduce((n, p) => n + p.capacity, 0),
  };
}

type Person = Awaited<ReturnType<typeof getCapacitySheet>>["load"]["people"][number];

/** A person's sprint: their work grouped by epic, most tickets first, then manual items, and their days. */
function cell(p: Person, site: string | null) {
  const epics = new Map<string, Work>();
  const loose: Person["tickets"] = [];
  for (const t of p.tickets) {
    if (!t.epic) loose.push(t);
    else {
      const e = epics.get(t.epic.key) ?? { key: t.epic.key, label: t.epic.summary, url: t.epic.url, tickets: [] };
      e.tickets.push(`${t.key} ${t.summary}`);
      epics.set(t.epic.key, e);
    }
  }
  const work: Work[] = [
    ...[...epics.values()].sort((a, b) => b.tickets.length - a.tickets.length),
    ...(loose.length
      ? [
          {
            key: null,
            label: `${loose.length} ${loose.length === 1 ? "ticket" : "tickets"} without an epic`,
            // One ticket opens itself; several open a Jira search for just those.
            url:
              loose.length === 1
                ? loose[0].url
                : site && `${site}/issues/?jql=${encodeURIComponent(`key in (${loose.map((t) => t.key).join(", ")})`)}`,
            tickets: loose.map((t) => `${t.key} ${t.summary}`),
          },
        ]
      : []),
    ...p.items.map((i) => ({ key: null, label: i.title, url: null, tickets: [] })),
  ];
  return { work, booked: p.calendarDays, capacity: p.capacity, leave: p.leave, away: p.away };
}

/** An epic, the tickets without one, or a manual item. Only epics have a `key`: they are what runs across sprints. */
type Work = { key: string | null; label: string; url: string | null; tickets: string[] };
/** A piece of work over the sprints `from` to `to` (indexes into a person's sprints), in its `lane` from the top. */
export type Span = Work & { from: number; to: number; lane: number };

/**
 * A person's work as spans: an epic in back-to-back sprints is one span across them. Spans take the top-most lane
 * free when they start, in sprint order and then each sprint's own order, so a continuing epic keeps its lane.
 */
export function spansOf(sprints: ({ work: Work[] } | null)[]) {
  const spans: Span[] = [];
  const last = new Map<string, Span>();
  sprints.forEach((c, i) => {
    for (const w of c?.work ?? []) {
      const run = w.key === null ? undefined : last.get(w.key);
      if (run?.to === i - 1) {
        run.to = i;
        run.tickets = [...new Set([...run.tickets, ...w.tickets])];
        continue;
      }
      const span = { ...w, from: i, to: i, lane: 0 };
      spans.push(span);
      if (w.key !== null) last.set(w.key, span);
    }
  });
  const ends: number[] = [];
  for (const s of spans) {
    const free = ends.findIndex((end) => end < s.from);
    s.lane = free < 0 ? ends.length : free;
    ends[s.lane] = s.to;
  }
  return spans;
}

/**
 * Days off the way a person writes them: back-to-back weekdays as a range (Friday to Monday too), the month once
 * per month. "7-8, 10, 15 Dec", "29, 31 Dec-1 Jan, 5 Jan", and a half day on its own as "16 (½) Dec".
 */
export function awayDates(away: { date: string; days: number }[]) {
  const runs: { from: string; to: string; half: boolean }[] = [];
  for (const d of away) {
    const last = runs.at(-1);
    const gap = last ? (Date.parse(d.date) - Date.parse(last.to)) / DAY_MS : 0;
    const friday = last && new Date(last.to).getUTCDay() === 5;
    if (last && !last.half && d.days === 1 && (gap === 1 || (gap === 3 && friday))) last.to = d.date;
    else runs.push({ from: d.date, to: d.date, half: d.days < 1 });
  }
  const month = (date: string) => date.slice(0, 7);
  const dayOf = (date: string) => Number(date.slice(8));
  return runs
    .map(({ from, to, half }, i) => {
      const across = month(from) !== month(to);
      const days =
        from === to ? `${dayOf(from)}` : across ? `${day(new Date(from))}-${dayOf(to)}` : `${dayOf(from)}-${dayOf(to)}`;
      // The month waits for the last of its days, except after a range into a new month.
      const next = runs[i + 1];
      const last = across || !next || month(next.from) !== month(to);
      return `${days}${half ? " (½)" : ""}${last ? ` ${day(new Date(to)).split(" ")[1]}` : ""}`;
    })
    .join(", ");
}

/** The Monday `weeks` weeks on from the Monday `from`. */
export const shiftWeeks = (from: string, weeks: number) => isoDay(new Date(Date.parse(from) + weeks * 7 * DAY_MS));
