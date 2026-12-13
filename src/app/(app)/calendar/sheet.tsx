import Link from "next/link";
import { notFound } from "next/navigation";
import { AirplaneTiltIcon } from "@phosphor-icons/react/dist/ssr";
import { Filters } from "./filters";
import { TicketSheet } from "./tickets";
import { ViewTabs, WeekNav } from "./toolbar";
import { href, label, type View } from "./view";
import { CapacityBar, rise } from "@/app/(app)/pods/[slug]/pod-ui";
import { isoDay } from "@/lib/format";
import { awayDates, bandwidthFrom, getBandwidth, BANDWIDTH_WEEKS, type Bandwidth, type Span } from "@/server/bandwidth";
import { mondayOf } from "@/server/planning";

type Person = Bandwidth["pods"][number]["people"][number];
/** The sheet's sections: a pod with its people, or a role with everyone in it. */
type Group = { key: string; name: string; link?: string; pm?: string | null; people: (Person & { pods?: string[] })[] };

/** Days off Calendar knows of in a sprint. */
type Away = { date: string; days: number }[];

/** Epics shown per cell before the rest fold into "+N more". */
const SHOWN = 3;
/** 4.5, 7, never 4.50; 4.55 is 4.6, which toFixed gets wrong for floats like it. */
const n = (d: number) => Math.round((d + Number.EPSILON) * 10) / 10;

export async function Sheet({
  query,
  pod,
  path,
}: {
  query: Record<string, string | string[] | undefined>;
  /** One pod's slug, for its own page. */
  pod?: string;
  path: string;
}) {
  const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const sheet = await getBandwidth(bandwidthFrom(str(query.from) || undefined));
  const scope = pod ? sheet.pods.find((p) => p.slug === pod) : undefined;
  if (pod && !scope) notFound();
  const by = query.by === "role" || query.by === "tickets" ? query.by : "pod";
  const byRole = by === "role";
  const view: View = {
    path,
    from: sheet.from,
    by,
    pms: str(query.pms),
    people: str(query.people),
    tickets: str(query.tickets),
  };
  // The PMs picked narrow the sheet to their pods.
  const pms = new Set(view.pms.split(",").filter(Boolean));
  const inScope = (p: { slug: string; pm: string | null }) =>
    (!scope || p.slug === scope.slug) && (!pms.size || (p.pm !== null && pms.has(p.pm)));
  const scoped = sheet.pods.filter(inScope);
  const scopedNames = new Set(scoped.map((p) => p.name));
  const sprints = sheet.tickets.map((s) => ({
    ...s,
    tickets: s.tickets.filter((t) => inScope(t.pod)),
  }));
  const picked = new Set(view.people.split(",").filter(Boolean).map(Number));
  const pickedTickets = new Set(view.tickets.split(",").filter(Boolean));
  const filtered = picked.size + pickedTickets.size > 0;
  // The people on the tickets picked show alongside the people picked.
  const onTickets = new Set(
    sprints.flatMap((s) =>
      s.tickets
        .filter((t) => pickedTickets.has(t.key))
        .flatMap((t) => Object.values(t.devs).flatMap((ds) => ds.flatMap((d) => (d.id === null ? [] : [d.id])))),
    ),
  );
  const all: Group[] = byRole
    ? sheet.roles.map((r) => ({
        key: r.name,
        name: r.name,
        people: r.people.filter((m) => m.pods?.some((n) => scopedNames.has(n))),
      }))
    : scoped.map((p) => ({
        key: p.slug,
        name: p.name,
        pm: p.pm,
        link: scope ? undefined : `/pods/${p.slug}/calendar`,
        people: p.people,
      }));
  const groups = all
    .map((g) => ({ ...g, people: g.people.filter((m) => !filtered || picked.has(m.id) || onTickets.has(m.id)) }))
    .filter((g) => g.people.length || (!filtered && !byRole));
  const everyone = href(view, { pms: "", people: "", tickets: "" });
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
            pms={
              scope
                ? []
                : [
                    ...Map.groupBy(
                      sheet.pods.filter((p) => p.pm),
                      (p) => p.pm!,
                    ),
                  ]
                    .map(([name, ps]) => ({ name, pods: ps.map((p) => p.name) }))
                    .sort((a, b) => a.name.localeCompare(b.name))
            }
            people={all
              .flatMap((g) => g.people)
              .filter((m, i, ms) => ms.findIndex((x) => x.id === m.id) === i)
              .map((m) => ({ id: m.id, name: m.name }))
              .sort((a, b) => a.name.localeCompare(b.name))}
            tickets={sprints
              .flatMap((s) => s.tickets)
              .filter((t, i, ts) => ts.findIndex((x) => x.key === t.key) === i)
              .map((t) => ({ key: t.key, summary: t.summary }))}
          />
          <ViewTabs view={view} />
        </div>
        {sheet.weeks.every((r) => !r.sprint) && (
          <p className="rounded-lg bg-fill px-3 py-2 text-sm text-ink-muted">
            No sprints in these weeks yet. A sprint shows here once it is on the DTP board in Jira, with its dates.
          </p>
        )}
        {by === "tickets" ? (
          <TicketSheet sprints={sprints} picked={picked} pickedTickets={pickedTickets} everyone={everyone} />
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
                        Nobody picked is in {scope?.name ?? "these weeks"}.{" "}
                        <Link href={everyone} className="font-medium text-accent hover:underline">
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
                          {pod.link ? (
                            <Link
                              href={pod.link}
                              className="text-sm font-semibold text-ink transition-colors hover:text-accent"
                            >
                              {pod.name}
                            </Link>
                          ) : (
                            <span className="text-sm font-semibold text-ink">{pod.name}</span>
                          )}
                          <span className="font-normal text-ink-faint tabular-nums">{pod.people.length}</span>
                          {pod.pm && <span className="text-xs font-normal text-ink-muted">PM {pod.pm}</span>}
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
              className="mx-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 px-1.5 py-1 text-ink-faint tabular-nums"
            >
              <span className="whitespace-nowrap">{n(c.capacity)}d free</span>
              <Leave days={c.leave} away={c.away} />
            </p>
          );
        const over = c.booked > c.capacity;
        return (
          <div
            key={i}
            style={style}
            className="mx-2 mt-1 flex flex-wrap items-center gap-x-2 gap-y-2 px-1.5"
            aria-label={`${n(c.booked)} of ${n(c.capacity)} days booked${c.leave ? `, ${leaveText(c.leave, c.away)}` : ""}`}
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
            {/* On a line of its own, so every bar lines up across people and the days always show in full. */}
            {c.leave > 0 && (
              <div className="flex w-full">
                <Leave days={c.leave} away={c.away} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** "On leave 7-8, 15 Dec and 1 more day": the dated days are from Calendar, the rest the lead entered. */
function leaveText(days: number, away: Away) {
  const dates = awayDates(away);
  const rest = days - away.reduce((sum, d) => sum + d.days, 0);
  const more = rest > 0 && `${n(rest)} ${dates ? "more " : ""}${rest === 1 ? "day" : "days"}`;
  return `On leave ${[dates, more].filter(Boolean).join(" and ")}`;
}

/**
 * Days off in a sprint, from Calendar or the lead, already taken out of its plannable days: when, if Calendar says,
 * with the days the lead entered on top as "+1d".
 */
function Leave({ days, away }: { days: number; away: Away }) {
  if (!days) return null;
  const dates = awayDates(away);
  const rest = days - away.reduce((sum, d) => sum + d.days, 0);
  return (
    <span
      title={leaveText(days, away)}
      className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md bg-fill px-1.5 py-0.5 text-ink-muted tabular-nums"
    >
      <AirplaneTiltIcon size={12} aria-hidden className="shrink-0" />
      <span className="truncate">
        {dates || `${n(days)}d leave`}
        {dates && rest > 0 && ` +${n(rest)}d`}
      </span>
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
