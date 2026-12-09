import Link from "next/link";
import { SkillDays, StatusIcon } from "@/app/(app)/pods/[slug]/pod-ui";
import { TicketKey } from "@/components/jira";
import type { Bandwidth } from "@/server/bandwidth";

/**
 * The sprints' tickets, each with its devs in the column of their role: the assignee and Dev Owners. Narrowed to
 * the tickets picked and those of the people picked.
 */
export function TicketSheet({
  sprints,
  picked,
  pickedTickets,
  everyone,
}: {
  sprints: Bandwidth["tickets"];
  picked: Set<number>;
  pickedTickets: Set<string>;
  /** The sheet's address without the filters. */
  everyone: string;
}) {
  const filtered = picked.size + pickedTickets.size > 0;
  const shown = sprints
    .map((s) => ({
      ...s,
      tickets: s.tickets.filter(
        (t) =>
          !filtered ||
          pickedTickets.has(t.key) ||
          Object.values(t.devs).some((d) => d.some((p) => p.id !== null && picked.has(p.id))),
      ),
    }))
    .filter((s) => s.tickets.length);
  const head = "border-b border-line bg-surface px-3 py-2.5 text-left font-medium text-ink-faint";
  const devs = "border-b border-line px-3 py-3 align-top";
  return (
    <>
      <div className="max-h-[calc(100dvh-5rem)] overflow-auto rounded-lg border border-line bg-surface shadow-card">
        <table className="w-full min-w-[60rem] table-fixed border-separate border-spacing-0 text-sm [&_tbody:last-child_tr:last-child>*]:border-b-0">
          <colgroup>
            <col />
            <col className="w-48" />
            <col className="w-48" />
            <col className="w-48" />
          </colgroup>
          <thead className="sticky top-0 z-20 text-xs">
            <tr>
              <th scope="col" className={head}>
                Ticket
              </th>
              <th scope="col" className={`${head} border-l`}>
                FE dev
              </th>
              <th scope="col" className={`${head} border-l`}>
                BE dev
              </th>
              <th scope="col" className={`${head} border-l`}>
                Mobile dev
              </th>
            </tr>
          </thead>
          {shown.length === 0 && (
            <tbody>
              <tr>
                <td colSpan={4} className="px-3 py-10 text-center text-ink-muted">
                  No tickets in these weeks{filtered ? " for this search" : ""}.{" "}
                  {filtered && (
                    <Link href={everyone} className="font-medium text-accent hover:underline">
                      Show everyone
                    </Link>
                  )}
                </td>
              </tr>
            </tbody>
          )}
          {shown.map((s) => (
            <tbody key={s.sprint.id}>
              <tr>
                <th colSpan={4} scope="colgroup" className="border-b border-line bg-sidebar px-3 py-2 text-left">
                  <span className="text-sm font-semibold text-ink">{s.sprint.name}</span>
                  <span className="ml-2 text-xs font-normal text-ink-faint tabular-nums">
                    {s.tickets.length} {s.tickets.length === 1 ? "ticket" : "tickets"}
                  </span>
                </th>
              </tr>
              {s.tickets.map((t) => (
                <tr key={t.key} className="transition-colors hover:bg-fill/40">
                  <td className="border-b border-line px-3 py-3 align-top">
                    <p className="flex items-baseline gap-2">
                      <TicketKey ticket={t} />
                      <span className="leading-5 font-medium text-ink">{t.summary}</span>
                    </p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
                      <span className="flex items-center gap-1.5 text-ink-muted">
                        <StatusIcon category={t.statusCategory} size={13} />
                        {t.status}
                      </span>
                      <span>
                        {t.pod.name}
                        {t.pod.pm && <span className="text-ink-muted"> · PM {t.pod.pm}</span>}
                      </span>
                      <SkillDays days={t.estimates} empty="Not estimated" />
                      {t.devs.other.length > 0 && <span>Also {t.devs.other.map((d) => d.name).join(", ")}</span>}
                    </p>
                  </td>
                  <td className={`${devs} border-l`}>
                    <Devs devs={t.devs.fe} picked={picked} />
                  </td>
                  <td className={`${devs} border-l`}>
                    <Devs devs={t.devs.be} picked={picked} />
                  </td>
                  <td className={`${devs} border-l`}>
                    <Devs devs={t.devs.mobile} picked={picked} />
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="max-w-3xl text-xs text-ink-faint">
        Each ticket&apos;s assignee and Dev Owners in Jira, in the column of their role in Settings: Mobile is set per
        person. Anyone else on a ticket, with another role or not in a pod, shows under it.
      </p>
    </>
  );
}

function Devs({ devs, picked }: { devs: { id: number | null; name: string }[]; picked: Set<number> }) {
  if (!devs.length) return <span className="text-ink-faint">-</span>;
  return (
    <ul className="flex flex-col items-start gap-1">
      {devs.map((d) => (
        <li
          key={d.id ?? d.name}
          className={`rounded-md px-1.5 py-0.5 text-xs leading-5 ${
            d.id !== null && picked.has(d.id) ? "bg-accent/10 font-medium text-accent" : "bg-fill text-ink"
          }`}
        >
          {d.name}
        </li>
      ))}
    </ul>
  );
}
