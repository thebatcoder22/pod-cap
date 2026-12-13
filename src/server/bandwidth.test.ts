import { describe, expect, it } from "vitest";
import { awayDates, roleOf, spansOf } from "./bandwidth";

const epic = (key: string, ...tickets: string[]) => ({ key, label: key, url: null, tickets });
const loose = { key: null, label: "1 ticket without an epic", url: null, tickets: ["DTP-1 x"] };

describe("spansOf", () => {
  it("runs an epic across back-to-back sprints as one span, and packs the rest into free lanes", () => {
    const spans = spansOf([
      { work: [epic("A", "DTP-1"), epic("B"), loose] },
      { work: [epic("B"), epic("A", "DTP-2"), loose] },
      null,
      { work: [epic("A"), epic("C")] },
    ]);
    expect(spans.map(({ label, from, to, lane }) => [label, from, to, lane])).toEqual([
      ["A", 0, 1, 0],
      ["B", 0, 1, 1],
      ["1 ticket without an epic", 0, 0, 2],
      // Tickets without an epic never join up: each sprint's are different tickets.
      ["1 ticket without an epic", 1, 1, 2],
      // A sprint without the epic breaks the run.
      ["A", 3, 3, 0],
      ["C", 3, 3, 1],
    ]);
    expect(spans[0].tickets).toEqual(["DTP-1", "DTP-2"]);
  });
});

describe("roleOf", () => {
  it("puts mobile people under Mobile, the rest under their main skill", () => {
    expect(roleOf({ mainSkill: "FE", mobile: true })).toBe("Mobile");
    expect(roleOf({ mainSkill: "FE", mobile: false })).toBe("Frontend");
    expect(roleOf({ mainSkill: "BE", mobile: false })).toBe("Backend");
    expect(roleOf({ mainSkill: "Data", mobile: false })).toBe("Data");
  });
});

describe("awayDates", () => {
  const full = (...dates: string[]) => dates.map((date) => ({ date, days: 1 }));

  it("writes ranges for back-to-back weekdays, across a weekend too, and each month once", () => {
    expect(awayDates(full("2026-12-07"))).toBe("7 Dec");
    expect(awayDates(full("2026-12-15", "2026-12-16"))).toBe("15-16 Dec");
    expect(awayDates(full("2026-12-18", "2026-12-21"))).toBe("18-21 Dec");
    expect(awayDates(full("2026-12-07", "2026-12-09", "2026-12-11", "2026-12-15"))).toBe("7, 9, 11, 15 Dec");
    expect(awayDates(full("2026-12-29", "2026-12-31", "2027-01-01", "2027-01-05"))).toBe("29, 31 Dec-1 Jan, 5 Jan");
    expect(awayDates(full("2026-12-30", "2027-01-04"))).toBe("30 Dec, 4 Jan");
    expect(awayDates([])).toBe("");
  });

  it("keeps a half day on its own", () => {
    expect(awayDates([...full("2026-12-15"), { date: "2026-12-16", days: 0.5 }, ...full("2026-12-17")])).toBe(
      "15, 16 (½), 17 Dec",
    );
  });
});
