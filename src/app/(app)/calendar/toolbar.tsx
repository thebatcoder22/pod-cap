import Link from "next/link";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react/dist/ssr";
import { isoDay } from "@/lib/format";
import { shiftWeeks, BANDWIDTH_WEEKS } from "@/server/bandwidth";
import { DAY_MS } from "@/server/planning-days";
import { href, label, type View } from "./view";

/** How far the arrows move: three sprints. */
const STEP = 6;

const VIEWS = [
  { by: "pod", label: "By pod" },
  { by: "role", label: "By role" },
  { by: "tickets", label: "By tickets" },
] as const;

/** People by pod or by role, or the sprints' tickets with their devs. */
export function ViewTabs({ view }: { view: View }) {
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

export function WeekNav({ view, thisWeek }: { view: View; thisWeek: string }) {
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
