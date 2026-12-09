import { day } from "@/lib/format";

export const label = (d: string) => day(new Date(`${d}T00:00:00Z`));

/** What the sheet shows: the weeks from `from`, by pod, by role or by ticket, narrowed to the PMs, people and tickets picked. */
export type View = {
  /** The page the sheet is on: Bandwidth, or one pod's. */
  path: string;
  from: string | null;
  by: "pod" | "role" | "tickets";
  pms: string;
  people: string;
  tickets: string;
};

/** The sheet's address for `view`, with `change` on top; a null `from` is this week. */
export const href = (view: View, change: Partial<View>) => {
  const { path, from, by, pms, people, tickets } = { ...view, ...change };
  const q = new URLSearchParams({
    ...(from && { from }),
    ...(by !== "pod" && { by }),
    ...(pms && { pms }),
    ...(people && { people }),
    ...(tickets && { tickets }),
  })
    .toString()
    .replaceAll("%2C", ",");
  return q ? `${path}?${q}` : path;
};
