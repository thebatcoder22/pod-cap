"use client";

import { useId, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { MagnifyingGlassIcon, TicketIcon, UserIcon, UsersThreeIcon, XIcon } from "@phosphor-icons/react";

type Person = { id: number; name: string };
type Ticket = { key: string; summary: string };
/** A PM, with the pods they run. */
type Pm = { name: string; pods: string[] };
type Option = { kind: "pm"; pm: Pm } | { kind: "person"; person: Person } | { kind: "ticket"; ticket: Ticket };

/** Tickets listed for a search; past this, typing more narrows them. */
const TICKETS_SHOWN = 8;
const idOf = (o: Option) =>
  o.kind === "pm" ? `m${o.pm.name}` : o.kind === "person" ? `p${o.person.id}` : `t${o.ticket.key}`;

/**
 * Narrows the sheet to the PMs' pods, and to the people and tickets picked, to see them side by side. All live in
 * the address (`pms=Ana`, `people=3,7`, `tickets=DTP-1,DTP-2`), so a view can be shared.
 */
export function Filters({ pms, people, tickets }: { pms: Pm[]; people: Person[]; tickets: Ticket[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();

  const ids = (name: string) => (params.get(name) ?? "").split(",").filter(Boolean);
  const pickedPms = ids("pms").flatMap((n) => pms.filter((p) => p.name === n));
  const pickedPeople = ids("people").flatMap((id) => people.filter((p) => p.id === Number(id)));
  const pickedTickets = ids("tickets").flatMap((key) => tickets.filter((t) => t.key === key));
  const query = text.trim().toLowerCase();
  const pmMatches = pms.filter((p) => !pickedPms.includes(p) && p.name.toLowerCase().includes(query));
  const personMatches = people.filter((p) => !pickedPeople.includes(p) && p.name.toLowerCase().includes(query));
  // Only once typing: there are far more tickets than people.
  const ticketMatches = query
    ? tickets
        .filter(
          (t) =>
            !pickedTickets.includes(t) &&
            (t.key.toLowerCase().includes(query) || t.summary.toLowerCase().includes(query)),
        )
        .slice(0, TICKETS_SHOWN)
    : [];
  const options: Option[] = [
    ...pmMatches.map((pm) => ({ kind: "pm" as const, pm })),
    ...personMatches.map((person) => ({ kind: "person" as const, person })),
    ...ticketMatches.map((ticket) => ({ kind: "ticket" as const, ticket })),
  ];
  const listed = open && options.length > 0;
  const any = pickedPms.length + pickedPeople.length + pickedTickets.length > 0;

  const go = (change: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString().replaceAll("%2C", ",");
    startTransition(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };
  const setPms = (ps: Pm[]) => go({ pms: ps.map((p) => p.name).join(",") });
  const setPeople = (ps: Person[]) => go({ people: ps.map((p) => p.id).join(",") });
  const setTickets = (ts: Ticket[]) => go({ tickets: ts.map((t) => t.key).join(",") });
  const pick = (o: Option) => {
    if (o.kind === "pm") setPms([...pickedPms, o.pm]);
    else if (o.kind === "person") setPeople([...pickedPeople, o.person]);
    else setTickets([...pickedTickets, o.ticket]);
    setText("");
    setActive(0);
    // Closed, so the sheet shows the pick; typing again opens the list for the next one.
    setOpen(false);
    input.current?.focus();
  };

  const chip = "inline-flex items-center gap-0.5 rounded-md bg-fill py-0.5 pr-0.5 pl-1.5 text-xs font-medium text-ink";
  const remove = "grid size-4 place-items-center rounded text-ink-faint transition hover:bg-line hover:text-ink";
  const heading =
    "mt-1 flex items-center gap-1.5 border-t border-line px-2 pt-2.5 pb-1 text-xs font-semibold text-ink first:mt-0 first:border-t-0 first:pt-1.5";
  const option = (o: Option, i: number) => (
    <li
      key={idOf(o)}
      id={`${list}-${idOf(o)}`}
      role="option"
      aria-selected={i === active}
      // Before the input's blur, which would close the list first.
      onMouseDown={(e) => {
        e.preventDefault();
        pick(o);
      }}
      onMouseEnter={() => setActive(i)}
      className={`flex cursor-pointer items-baseline gap-2 rounded-md px-2 py-1.5 text-sm ${i === active ? "bg-fill text-ink" : "text-ink-muted"}`}
    >
      {o.kind === "pm" ? (
        <>
          <span className="truncate">{o.pm.name}</span>
          <span className="ml-auto shrink-0 truncate pl-3 text-xs text-ink-faint">{o.pm.pods.join(", ")}</span>
        </>
      ) : o.kind === "person" ? (
        <span className="truncate">{o.person.name}</span>
      ) : (
        <>
          <span className="shrink-0 font-mono text-xs text-ink-faint">{o.ticket.key}</span>
          <span className="truncate">{o.ticket.summary}</span>
        </>
      )}
    </li>
  );
  return (
    <div role="search" aria-busy={pending} className={`relative transition ${pending ? "opacity-60" : ""}`}>
      <div
        onClick={() => input.current?.focus()}
        className="flex min-h-9 w-80 flex-wrap items-center gap-1 rounded-lg border border-line bg-surface py-1.5 pr-1.5 pl-3 text-sm shadow-card transition focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent"
      >
        <MagnifyingGlassIcon size={14} aria-hidden className="shrink-0 text-ink-faint" />
        {pickedPms.map((pm) => (
          <span key={pm.name} className={chip}>
            <span className="text-ink-faint">PM</span> {pm.name}
            <button type="button" onClick={() => setPms(pickedPms.filter((x) => x !== pm))} className={remove}>
              <XIcon size={10} aria-hidden />
              <span className="sr-only">Remove PM {pm.name}</span>
            </button>
          </span>
        ))}
        {pickedPeople.map((p) => (
          <span key={p.id} className={chip}>
            {p.name}
            <button type="button" onClick={() => setPeople(pickedPeople.filter((x) => x !== p))} className={remove}>
              <XIcon size={10} aria-hidden />
              <span className="sr-only">Remove {p.name}</span>
            </button>
          </span>
        ))}
        {pickedTickets.map((t) => (
          <span key={t.key} title={t.summary} className={`${chip} font-mono`}>
            {t.key}
            <button type="button" onClick={() => setTickets(pickedTickets.filter((x) => x !== t))} className={remove}>
              <XIcon size={10} aria-hidden />
              <span className="sr-only">Remove {t.key}</span>
            </button>
          </span>
        ))}
        <input
          ref={input}
          role="combobox"
          aria-label="Search PMs, people or tickets"
          aria-expanded={listed}
          aria-controls={list}
          aria-activedescendant={listed && options[active] ? `${list}-${idOf(options[active])}` : undefined}
          aria-autocomplete="list"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((a) => (a + step + options.length) % Math.max(1, options.length));
            } else if (e.key === "Enter" && listed && options[active]) {
              e.preventDefault();
              pick(options[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            } else if (e.key === "Backspace" && !text) {
              if (pickedTickets.length) setTickets(pickedTickets.slice(0, -1));
              else if (pickedPeople.length) setPeople(pickedPeople.slice(0, -1));
              else if (pickedPms.length) setPms(pickedPms.slice(0, -1));
            }
          }}
          placeholder={any ? "Add more" : "Search PMs, people or tickets"}
          className="h-6 min-w-24 flex-1 bg-transparent px-1 outline-none placeholder:text-ink-faint"
        />
        {any && (
          <button
            type="button"
            onClick={() => go({ pms: "", people: "", tickets: "" })}
            className="grid size-6 shrink-0 place-items-center rounded-md text-ink-faint transition hover:bg-fill hover:text-ink"
          >
            <XIcon size={12} aria-hidden />
            <span className="sr-only">Show everyone</span>
          </button>
        )}
      </div>
      {listed && (
        <ul
          id={list}
          role="listbox"
          aria-label="PMs, people and tickets"
          className="absolute top-full left-0 z-30 mt-1 max-h-80 w-[28rem] max-w-[calc(100vw-2rem)] overflow-auto rounded-lg border border-line bg-surface p-1 shadow-card"
        >
          {[
            { name: "PMs", Icon: UsersThreeIcon, count: pmMatches.length },
            { name: "People", Icon: UserIcon, count: personMatches.length },
            { name: "Tickets", Icon: TicketIcon, count: ticketMatches.length },
          ].map((g, gi, gs) => {
            const start = gs.slice(0, gi).reduce((n, x) => n + x.count, 0);
            return (
              g.count > 0 && [
                <li key={g.name} role="presentation" className={heading}>
                  <g.Icon size={13} aria-hidden className="text-ink-faint" />
                  {g.name}
                  <span className="font-normal text-ink-faint tabular-nums">{g.count}</span>
                </li>,
                ...options.slice(start, start + g.count).map((o, i) => option(o, start + i)),
              ]
            );
          })}
        </ul>
      )}
    </div>
  );
}
