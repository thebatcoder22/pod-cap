"use client";

import { useId, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CaretDownIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";

type Option = { id: number; name: string };

/**
 * Narrows the sheet to the people picked, to compare them side by side, and to one pod.
 * Both live in the address (`people=3,7`, `pod=canopy`), so a view can be shared.
 */
export function Filters({ pods, people }: { pods: { slug: string; name: string }[]; people: Option[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();

  const pod = params.get("pod") ?? "";
  const picked = (params.get("people") ?? "")
    .split(",")
    .map(Number)
    .flatMap((id) => people.filter((p) => p.id === id));
  const query = text.trim().toLowerCase();
  const matches = people.filter((p) => !picked.includes(p) && p.name.toLowerCase().includes(query));

  const go = (change: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString().replaceAll("%2C", ",");
    startTransition(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };
  const setPicked = (ids: number[]) => go({ people: ids.join(",") });
  const pick = (p: Option) => {
    setPicked([...picked.map((x) => x.id), p.id]);
    setText("");
    setActive(0);
    // Closed, so the sheet shows the pick; typing again opens the list for the next one.
    setOpen(false);
    input.current?.focus();
  };

  const field =
    "rounded-lg border border-line bg-surface text-sm shadow-card transition focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent";
  return (
    <div
      role="search"
      aria-busy={pending}
      className={`flex items-start gap-2 transition ${pending ? "opacity-60" : ""}`}
    >
      <div className="relative">
        <div
          onClick={() => input.current?.focus()}
          className={`${field} flex min-h-9 w-64 flex-wrap items-center gap-1 py-1.5 pr-1.5 pl-3`}
        >
          <MagnifyingGlassIcon size={14} aria-hidden className="shrink-0 text-ink-faint" />
          {picked.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-0.5 rounded-md bg-fill py-0.5 pr-0.5 pl-1.5 text-xs font-medium text-ink"
            >
              {p.name}
              <button
                type="button"
                onClick={() => setPicked(picked.filter((x) => x !== p).map((x) => x.id))}
                className="grid size-4 place-items-center rounded text-ink-faint transition hover:bg-line hover:text-ink"
              >
                <XIcon size={10} aria-hidden />
                <span className="sr-only">Remove {p.name}</span>
              </button>
            </span>
          ))}
          <input
            ref={input}
            role="combobox"
            aria-label="Show people"
            aria-expanded={open && matches.length > 0}
            aria-controls={list}
            aria-activedescendant={open && matches[active] ? `${list}-${matches[active].id}` : undefined}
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
                setActive((a) => (a + step + matches.length) % Math.max(1, matches.length));
              } else if (e.key === "Enter" && open && matches[active]) {
                e.preventDefault();
                pick(matches[active]);
              } else if (e.key === "Escape") {
                setOpen(false);
              } else if (e.key === "Backspace" && !text && picked.length) {
                setPicked(picked.slice(0, -1).map((x) => x.id));
              }
            }}
            placeholder={picked.length ? "Add someone" : "Search people"}
            className="h-6 min-w-20 flex-1 bg-transparent px-1 outline-none placeholder:text-ink-faint"
          />
          {picked.length > 0 && (
            <button
              type="button"
              onClick={() => setPicked([])}
              className="grid size-6 shrink-0 place-items-center rounded-md text-ink-faint transition hover:bg-fill hover:text-ink"
            >
              <XIcon size={12} aria-hidden />
              <span className="sr-only">Show everyone</span>
            </button>
          )}
        </div>
        {open && matches.length > 0 && (
          <ul
            id={list}
            role="listbox"
            aria-label="People"
            className="absolute top-full right-0 left-0 z-30 mt-1 max-h-72 overflow-auto rounded-lg border border-line bg-surface p-1 shadow-card"
          >
            {matches.map((p, i) => (
              <li
                key={p.id}
                id={`${list}-${p.id}`}
                role="option"
                aria-selected={i === active}
                // Before the input's blur, which would close the list first.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(p);
                }}
                onMouseEnter={() => setActive(i)}
                className={`cursor-pointer truncate rounded-md px-2 py-1.5 text-sm ${i === active ? "bg-fill text-ink" : "text-ink-muted"}`}
              >
                {p.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <span className="relative">
        <select
          aria-label="Filter by pod"
          value={pod}
          onChange={(e) => go({ pod: e.target.value })}
          className={`${field} h-9 min-w-32 cursor-pointer appearance-none pr-9 pl-3 font-medium hover:bg-fill ${pod ? "text-ink" : "text-ink-muted"}`}
        >
          <option value="">All pods</option>
          {pods.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.name}
            </option>
          ))}
        </select>
        <CaretDownIcon
          size={12}
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-faint"
        />
      </span>
    </div>
  );
}
