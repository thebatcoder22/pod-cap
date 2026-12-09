import { Suspense } from "react";
import Link from "next/link";
import { AirplaneTiltIcon, CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react/dist/ssr";
import { Filters } from "./filters";
import { TicketSheet } from "./tickets";
import { CapacityBar, rise } from "@/app/(app)/pods/[slug]/pod-ui";
import { day, isoDay } from "@/lib/format";
import {
  bandwidthFrom,
  getBandwidth,
  shiftWeeks,
  BANDWIDTH_WEEKS,
  type Bandwidth,
  type Span,
} from "@/server/bandwidth";
import { mondayOf } from "@/server/planning";
import { DAY_MS } from "@/server/planning-days";
import { requireViewer } from "@/server/session";

type Person = Bandwidth["pods"][number]["people"][number];
/** The sheet's sections: a pod with its people, or a role with everyone in it. */
type Group = { key: string; name: string; calendar?: string; people: (Person & { pods?: string[] })[] };

/** How far the arrows move: three sprints. */
const STEP = 6;
/** Epics shown per cell before the rest fold into "+N more". */
const SHOWN = 3;
const label = (d: string) => day(new Date(`${d}T00:00:00Z`));
/** 4.5, 7, never 4.50; 4.55 is 4.6, which toFixed gets wrong for floats like it. */
const n = (d: number) => Math.round((d + Number.EPSILON) * 10) / 10;

export default function BandwidthPage({ searchParams }: PageProps<"/calendar">) {
  return (
    <div className="space-y-6">
      <header className="rise space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Bandwidth</h1>
        <p className="max-w-2xl text-sm text-ink-muted">
          Who is working on what, sprint by sprint, across every pod: the epics of the tickets each person owns in Jira,
          and their days booked against the days they can plan.
        </p>
      </header>
      <Suspense fallback={<div aria-hidden className="h-[36rem] animate-pulse rounded-lg bg-fill" />}>
        <Sheet searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Sheet({ searchParams }: Pick<PageProps<"/calendar">, "searchParams">) {
  const [{ from, by, people, pod }] = await Promise.all([searchParams, requireViewer()]);
  const sheet = await getBandwidth(bandwidthFrom(typeof from === "string" ? from : undefined));
  const byRole = by === "role";
  const tickets = by === "tickets";
  const all: Group[] = byRole
    ? sheet.roles.map((r) => ({ key: r.name, name: r.name, people: r.people }))
    : sheet.pods.map((p) => ({ key: p.slug, name: p.name, calendar: `/pods/${p.slug}/calendar`, people: p.people }));
  const view: View = {
    from: sheet.from,
    by: byRole ? "role" : tickets ? "tickets" : "pod",
    people: typeof people === "string" ? people : "",
    pod: typeof pod === "string" ? pod : "",
  };
  const picked = new Set(view.people.split(",").filter(Boolean).map(Number));
  const podName = sheet.pods.find((p) => p.slug === view.pod)?.name;
  // By pod, a pod is its section; by role, it is the people in it.
  const groups = all
    .filter((g) => !podName || byRole || g.key === view.pod)
    .map((g) => ({
      ...g,
      people: g.people.filter(
        (m) => (!picked.size || picked.has(m.id)) && (!podName || !byRole || m.pods?.includes(podName)),
      ),
    }))
    .filter((g) => g.people.length || (!picked.size && !byRole));
  const thisWeek = mondayOf(isoDay(new Date()));
  // One scale for every bar on the sheet, so a long bar is a heavy sprint wherever it sits.
  const max = Math.max(
    1,
    ...all.flatMap((p) => p.people.flatMap((m) => m.sprints.flatMap((c) => (c ? [c.capacity, c.booked] : [])))),
  );
  const columns = sheet.weeks.flatMap((r) => r.weeks).length + 1;

  return (
    <div {...rise(1)}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-start gap-2">
          <WeekNav view={view} thisWeek={thisWeek} />
          <Filters
            pods={sheet.pods.map((p) => ({ slug: p.slug, name: p.name }))}
            people={sheet.roles
              .flatMap((r) => r.people)
              .map((m) => ({ id: m.id, name: m.name }))
              .sort((a, b) => a.name.localeCompare(b.name))}
          />
          <ViewTabs view={view} />
        </div>
        {sheet.weeks.every((r) => !r.sprint) && (
          <p className="rounded-lg bg-fill px-3 py-2 text-sm text-ink-muted">
            No sprints in these weeks yet. A sprint shows here once it is on the DTP board in Jira, with its dates.
          </p>
        )}
        {tickets ? (
          <TicketSheet
            sprints={sheet.tickets}
            picked={picked}
            pod={podName ? view.pod : null}
            everyone={href(view, { people: "", pod: "" })}
          />
        ) : (
          <>
            {/* Scrolls both ways in itself, so the sprint header can stick to its top while the names stick to its left. */}
            <div className="max-h-[calc(100dvh-5rem)] overflow-auto rounded-lg border border-line bg-surface shadow-card">
              <table className="w-full min-w-[131rem] table-fixed border-separate border-spacing-0 text-xs [&_tbody:last-child_tr:last-child>*]:border-b-0">
                <caption className="sr-only">
                  Bandwidth for the {BANDWIDTH_WEEKS} weeks from {label(sheet.from)}
                </caption>
                <colgroup>
                  <col className="w-44" />
                  {sheet.weeks
                    .flatMap((r) => r.weeks)
                    .map((w) => (
                      <col key={w} />
                    ))}
                </colgroup>
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th
                      rowSpan={2}
                      scope="col"
                      className="sticky left-0 z-10 border-r border-b border-line bg-surface px-3 text-left font-medium text-ink-faint"
                    >
                      Person
                    </th>
                    {sheet.weeks.map((r) => (
                      <th
                        key={r.weeks[0]}
                        colSpan={r.weeks.length}
                        scope="colgroup"
                        className={`truncate border-r border-line px-3 pt-2.5 pb-1 text-left last:border-r-0 ${
                          r.sprint ? "bg-surface font-medium text-ink" : "bg-sidebar font-normal text-ink-faint"
                        }`}
                      >
                        {r.sprint?.name ?? "No sprint"}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {sheet.weeks.map((r) =>
                      r.weeks.map((w, i) => (
                        <th
                          key={w}
                          scope="col"
                          aria-label={`${w === thisWeek ? "This week, week" : "Week"} of ${label(w)}`}
                          className={`border-b border-line px-3 pb-2 text-left font-normal tabular-nums ${
                            i === r.weeks.length - 1 ? "border-r last:border-r-0" : ""
                          } ${r.sprint ? "bg-surface" : "bg-sidebar"} ${w === thisWeek ? "font-medium text-accent" : "text-ink-faint"}`}
                        >
                          {/* A tick where each week after a sprint's first begins, so the dates read as columns. */}
                          <span
                            className={`-ml-3 flex h-4 items-center gap-1.5 pl-3 ${i > 0 ? "border-l border-line-strong" : ""}`}
                          >
                            {w === thisWeek && <span aria-hidden className="size-1.5 rounded-full bg-accent" />}
                            {label(w)}
                          </span>
                        </th>
                      )),
                    )}
                  </tr>
                </thead>
                {groups.length === 0 && (
                  <tbody>
                    <tr>
                      <td colSpan={columns} className="px-3 py-10 text-center text-sm text-ink-muted">
                        Nobody picked is in {podName ?? "this view"}.{" "}
                        <Link
                          href={href(view, { people: "", pod: "" })}
                          className="font-medium text-accent hover:underline"
                        >
                          Show everyone
                        </Link>
                      </td>
                    </tr>
                  </tbody>
                )}
                {groups.map((pod) => (
                  <tbody key={pod.key}>
                    <tr>
                      <th
                        colSpan={columns}
                        scope="colgroup"
                        className="border-b border-line bg-sidebar px-0 py-0 text-left"
                      >
                        <span className="sticky left-0 inline-flex items-baseline gap-3 px-3 py-2">
                          <span className="text-sm font-semibold text-ink">{pod.name}</span>
                          {pod.calendar ? (
                            <Link
                              href={pod.calendar}
                              className="font-normal text-ink-faint transition-colors hover:text-accent"
                            >
                              Calendar
                            </Link>
                          ) : (
                            <span className="font-normal text-ink-faint tabular-nums">{pod.people.length}</span>
                          )}
                        </span>
                      </th>
                    </tr>
                    {pod.people.length === 0 && (
                      <tr>
                        <td colSpan={columns} className="border-b border-line px-3 py-3 text-ink-faint">
                          Nobody in this pod yet.
                        </td>
                      </tr>
                    )}
                    {pod.people.map((person) => (
                      <tr key={person.id}>
                        <th
                          scope="row"
                          className="sticky left-0 z-10 truncate border-r border-b border-line bg-surface px-3 py-2.5 text-left align-top text-sm font-medium text-ink"
                        >
                          <span className="block truncate">{person.name}</span>
                          {person.pods && (
                            <span className="block truncate text-xs font-normal text-ink-faint">
                              {person.pods.join(" and ")}
                            </span>
                          )}
                        </th>
                        <td colSpan={columns - 1} className="h-px border-b border-line p-0 align-top">
                          <Timeline person={person} runs={sheet.weeks} max={max} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
            <p className="max-w-3xl text-xs text-ink-faint">
              Days booked of plannable days in each sprint, after leave, holidays and the focus factor. Leave is from
              Google Calendar Out of office or what the pod entered, whichever is more.{" "}
              {byRole
                ? "Each person shows once, with the work and days of all of their pods. Mobile is set per person in Settings."
                : "Someone in two pods shows in each, with that pod's share of their days and work."}{" "}
              Hover an epic for its tickets.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * One person's sprints as one grid of week columns: each epic is a chip across the back-to-back sprints it runs
 * through, in the same lane all the way, then how full each sprint is.
 */
function Timeline({ person, runs, max }: { person: Person; runs: Bandwidth["weeks"]; max: number }) {
  const starts = runs.map((_, i) => runs.slice(0, i).reduce((n, r) => n + r.weeks.length, 1));
  const across = (from: number, to: number) => `${starts[from]} / ${starts[to] + runs[to].weeks.length}`;
  const hidden = person.sprints.map((_, i) => person.spans.filter((s) => s.lane >= SHOWN && s.from <= i && i <= s.to));
  const lanes = Math.min(SHOWN, Math.max(1, ...person.spans.map((s) => s.lane + 1)));
  const more = hidden.some((h) => h.length > 0);
  // A padding row each end, so the sprint backgrounds and borders run the full height.
  const bars = lanes + (more ? 3 : 2);
  return (
    <div
      // Fills the row, which a name over two lines can make taller: the bottom padding row takes the rest.
      className="grid h-full"
      style={{
        gridTemplateColumns: `repeat(${starts.at(-1)! + runs.at(-1)!.weeks.length - 1}, minmax(0, 1fr))`,
        gridTemplateRows: `0.5rem repeat(${bars - 1}, auto) minmax(0.5rem, 1fr)`,
      }}
    >
      {runs.map((r, i) => (
        <div
          key={r.weeks[0]}
          aria-hidden
          style={{ gridColumn: across(i, i), gridRow: "1 / -1" }}
          className={`${i < runs.length - 1 ? "border-r border-line" : ""} ${r.sprint ? "" : "bg-sidebar"}`}
        />
      ))}
      {person.spans
        .filter((s) => s.lane < SHOWN)
        .map((s) => (
          <Epic
            key={`${s.from}-${s.lane}`}
            work={s}
            className="mx-2 mb-1"
            style={{ gridColumn: across(s.from, s.to), gridRow: s.lane + 2 }}
          />
        ))}
      {hidden.map(
        (h, i) =>
          h.length > 0 && (
            <details
              key={i}
              className="group mx-2 mb-1 flex min-w-0 flex-col gap-1"
              style={{ gridColumn: across(i, i), gridRow: lanes + 2 }}
            >
              <summary className="order-last cursor-pointer list-none rounded-md px-1.5 text-ink-faint transition-colors hover:text-accent [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">+{h.length} more</span>
                <span className="hidden group-open:inline">Show less</span>
              </summary>
              <div className="space-y-1">
                {h.map((w) => (
                  <Epic key={w.label} work={w} />
                ))}
              </div>
            </details>
          ),
      )}
      {person.sprints.map((c, i) => {
        if (!c) return null;
        const style = { gridColumn: across(i, i), gridRow: c.work.length ? bars : 2 };
        // Free bandwidth is what product looks for, so an empty sprint says how much.
        if (!c.work.length)
          return (
            <p
              key={i}
              style={style}
              className="mx-2 flex items-center gap-2 px-1.5 py-1 whitespace-nowrap text-ink-faint tabular-nums"
            >
              <span>{n(c.capacity)}d free</span>
              <Leave days={c.leave} />
            </p>
          );
        const over = c.booked > c.capacity;
        return (
          <div
            key={i}
            style={style}
            className="mx-2 mt-1 flex items-center gap-2 px-1.5"
            aria-label={`${n(c.booked)} of ${n(c.capacity)} days booked${c.leave ? `, ${n(c.leave)} days leave` : ""}`}
          >
            <CapacityBar
              used={c.booked}
              capacity={c.capacity}
              max={max}
              tone="bg-accent"
              i={0}
              className="flex flex-1"
            />
            <span className={`shrink-0 tabular-nums ${over ? "font-medium text-danger" : "text-ink-muted"}`}>
              {n(c.booked)}/{n(c.capacity)}d
            </span>
            <Leave days={c.leave} />
          </div>
        );
      })}
    </div>
  );
}

/** Days off in a sprint, from Calendar or the lead, already taken out of its plannable days. */
function Leave({ days }: { days: number }) {
  if (!days) return null;
  return (
    <span
      title={`On leave ${n(days)} ${days === 1 ? "day" : "days"} in this sprint`}
      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-fill px-1.5 py-0.5 text-ink-muted tabular-nums"
    >
      <AirplaneTiltIcon size={12} aria-hidden />
      {n(days)}d leave
    </span>
  );
}

/** One epic chip: links to Jira when it can, hover lists its tickets. */
function Epic({ work: w, className = "", style }: { work: Span; className?: string; style?: React.CSSProperties }) {
  const tip = [w.label, ...w.tickets].join("\n");
  const chip = `${className} block min-w-0 truncate rounded-md bg-fill px-1.5 py-1 text-ink`;
  return w.url ? (
    <a
      href={w.url}
      target="_blank"
      rel="noreferrer"
      title={tip}
      style={style}
      className={`${chip} transition hover:ring-1 hover:ring-line-strong`}
    >
      {w.label}
    </a>
  ) : (
    <span title={tip} style={style} className={chip}>
      {w.label}
    </span>
  );
}

/** What the sheet shows: the weeks from `from`, by pod or by role, narrowed to the people picked and one pod. */
type View = { from: string | null; by: "pod" | "role" | "tickets"; people: string; pod: string };

/** The sheet's address for `view`, with `change` on top; a null `from` is this week. */
const href = (view: View, change: Partial<View>) => {
  const { from, by, people, pod } = { ...view, ...change };
  const q = new URLSearchParams({
    ...(from && { from }),
    ...(by !== "pod" && { by }),
    ...(people && { people }),
    ...(pod && { pod }),
  })
    .toString()
    .replaceAll("%2C", ",");
  return q ? `/calendar?${q}` : "/calendar";
};

const VIEWS = [
  { by: "pod", label: "By pod" },
  { by: "role", label: "By role" },
  { by: "tickets", label: "Tickets" },
] as const;

/** People by pod or by role, or the sprints' tickets with their devs. */
function ViewTabs({ view }: { view: View }) {
  return (
    <nav aria-label="View" className="ml-auto flex h-9 items-center rounded-lg bg-fill p-1">
      {VIEWS.map(({ by, label }) => (
        <Link
          key={by}
          href={href(view, { by })}
          aria-current={view.by === by ? "page" : undefined}
          className={`flex h-7 items-center rounded-md px-3 text-sm font-medium transition active:scale-[0.97] ${
            view.by === by ? "bg-surface text-ink shadow-card" : "text-ink-muted hover:text-ink"
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

function WeekNav({ view, thisWeek }: { view: View; thisWeek: string }) {
  const from = view.from!;
  const last = shiftWeeks(from, BANDWIDTH_WEEKS - 1);
  const step =
    "grid h-full w-9 place-items-center text-ink-muted transition hover:bg-fill hover:text-ink active:scale-[0.94]";
  return (
    <div className="flex items-center gap-1">
      <div className="flex h-9 items-stretch overflow-hidden rounded-lg border border-line bg-surface shadow-card">
        <Link href={href(view, { from: shiftWeeks(from, -STEP) })} className={step}>
          <CaretLeftIcon size={14} aria-hidden />
          <span className="sr-only">Earlier weeks</span>
        </Link>
        <h2 className="flex min-w-36 items-center justify-center border-x border-line px-3 text-sm font-medium tabular-nums">
          {label(from)} - {label(isoDay(new Date(Date.parse(last) + 4 * DAY_MS)))}
        </h2>
        <Link href={href(view, { from: shiftWeeks(from, STEP) })} className={step}>
          <CaretRightIcon size={14} aria-hidden />
          <span className="sr-only">Later weeks</span>
        </Link>
      </div>
      {from !== thisWeek && (
        <Link
          href={href(view, { from: null })}
          className="flex h-9 items-center rounded-lg px-2.5 text-sm font-medium text-ink-muted transition hover:bg-fill hover:text-ink"
        >
          This week
        </Link>
      )}
    </div>
  );
}
