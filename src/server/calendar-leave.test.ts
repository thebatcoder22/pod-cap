import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { desc } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { calendarLeave, syncRuns } from "@/db/schema";
import { resetDb } from "../../tests/db";
import { fakeJira } from "../../tests/fake-jira";
import { awayDays, syncCalendarLeave } from "./calendar-leave";
import { getCapacitySheet, setLeave } from "./capacity";
import { calendarClient, CalendarError, type CalendarClient, type OutOfOffice } from "./google-calendar";
import { getPodPage } from "./pods";
import { setEmail } from "./people";
import { ForbiddenError } from "./permissions";
import { addHoliday, saveJiraSettings } from "./settings";
import { getSprintView } from "./sprints";
import { runSync } from "./sync";
import { viewerForEmail } from "./viewer";

const timed = (start: string, end: string): OutOfOffice => ({ start: { dateTime: start }, end: { dateTime: end } });

describe("awayDays", () => {
  it("counts an all-day event's weekdays in full, its end day not included", () => {
    // Fri 30 Oct to Tue 3 Nov: Friday and Monday.
    const days = awayDays([{ start: { date: "2026-10-30" }, end: { date: "2026-11-03" } }], "2026-10-01", "2026-11-30");
    expect([...days]).toEqual([
      ["2026-10-30", 1],
      ["2026-11-02", 1],
    ]);
  });

  it("counts a timed event a full day over half the working day in India, a half day under, and nights as none", () => {
    const days = awayDays(
      [
        // Google's own full-day Out of office: midnight to midnight.
        timed("2026-10-27T00:00:00+05:30", "2026-10-28T00:00:00+05:30"),
        // An afternoon: 14:00 to 18:00 is 4 hours.
        timed("2026-10-29T14:00:00+05:30", "2026-10-29T20:00:00+05:30"),
        // A morning written in UTC: 09:00 to 15:00 India time.
        timed("2026-10-30T03:30:00Z", "2026-10-30T09:30:00Z"),
        // Overnight, outside working hours on both days.
        timed("2026-11-02T20:00:00+05:30", "2026-11-03T08:00:00+05:30"),
      ],
      "2026-10-01",
      "2026-11-30",
    );
    expect([...days]).toEqual([
      ["2026-10-27", 1],
      ["2026-10-29", 0.5],
      ["2026-10-30", 1],
    ]);
  });

  it("keeps the larger of overlapping events, and only days in the window", () => {
    const days = awayDays(
      [
        timed("2026-10-27T09:00:00+05:30", "2026-10-27T11:00:00+05:30"),
        { start: { date: "2026-10-26" }, end: { date: "2026-10-31" } },
      ],
      "2026-10-27",
      "2026-10-28",
    );
    expect([...days]).toEqual([
      ["2026-10-27", 1],
      ["2026-10-28", 1],
    ]);
  });
});

// On board 267: "Oct Spint 2" runs Mon 26 Oct to Fri 6 Nov 2026, ten weekdays.
const OCT_SPRINT_2 = "432";

function fakeCalendar(events: Record<string, OutOfOffice[]>, fail = false) {
  const asked: string[] = [];
  const client: CalendarClient = {
    async outOfOffice(email) {
      asked.push(email);
      if (fail) throw new CalendarError(`${email}: 401 nope`);
      return events[email] ?? [];
    },
  };
  return { make: () => client, asked };
}

async function sheet() {
  const page = (await getPodPage("roadmap-2"))!;
  const view = await getSprintView(page.pod.jiraPodOptionId, OCT_SPRINT_2);
  return getCapacitySheet(page, view.sprint!, view.tickets);
}
const person = async (name: string) => (await sheet()).people.find((p) => p.name === name)!;
const idOf = async (name: string) => (await getPodPage("roadmap-2"))!.members.find((m) => m.name === name)!.id;

describe("leave from Google Calendar", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-28T10:00:00+05:30"));
    await resetDb();
    const aman = (await viewerForEmail("aman@delightree.com"))!;
    await saveJiraSettings(aman, {
      site: "https://delightree.atlassian.net",
      email: "aman@delightree.com",
      token: "t",
    });
    await setEmail(aman, await idOf("Mayank Awasthi"), " Mayank@Delightree.com ");
  });
  afterEach(() => vi.useRealTimers());

  it("reads only people with an email, which the admin sets to a Delightree address no one else has", async () => {
    const aman = (await viewerForEmail("aman@delightree.com"))!;
    const muthu = await idOf("Muthaiyan Mani");
    await expect(setEmail(aman, muthu, "muthu@gmail.com")).rejects.toThrow("Enter their @delightree.com address.");
    await expect(setEmail(aman, muthu, "mayank@delightree.com")).rejects.toThrow(
      "Mayank Awasthi already has mayank@delightree.com.",
    );
    const mayank = (await viewerForEmail("mayank@delightree.com"))!;
    await expect(setEmail(mayank, muthu, "muthu@delightree.com")).rejects.toThrow(ForbiddenError);

    const calendar = fakeCalendar({});
    await syncCalendarLeave(calendar.make);
    expect(calendar.asked.toSorted()).toEqual([
      "abdullah@delightree.com",
      "aman@delightree.com",
      "mayank@delightree.com",
      "rahul@delightree.com",
      "shikhar@delightree.com",
    ]);
  });

  it("takes a linked person's email from Jira when Jira shows it, and never overwrites one", async () => {
    const jira = fakeJira();
    type Assignee = { accountId: string; displayName: string; emailAddress?: string };
    // Rahul's account shows another address than the one he has; Muthaiyan's is the only one Jira shows him by.
    (jira.issue("DTP-4625").fields.assignee as Assignee).emailAddress = "rahul.s@delightree.com";
    jira.issue("DTP-163").fields.assignee = {
      accountId: "a-muthu",
      displayName: "Muthaiyan Mani",
      emailAddress: "Muthu@delightree.com",
    };
    await runSync(jira.make, fakeCalendar({}).make);
    expect((await viewerForEmail("rahul@delightree.com"))!.name).toBe("Rahul Saharan");
    expect((await viewerForEmail("muthu@delightree.com"))!.name).toBe("Muthaiyan Mani");
  });

  it("counts a sync's Out of office days as leave in the sprint, and takes them away when they are deleted", async () => {
    const calendar = fakeCalendar({
      "mayank@delightree.com": [
        { start: { date: "2026-10-29" }, end: { date: "2026-10-31" } },
        timed("2026-11-04T14:00:00+05:30", "2026-11-04T18:00:00+05:30"),
      ],
    });
    expect(await runSync(fakeJira().make, calendar.make)).toEqual({ status: "succeeded" });
    expect(calendar.asked).toContain("aman@delightree.com");
    // Thu, Fri and a half day: (10 - 2.5) x 70%.
    expect(await person("Mayank Awasthi")).toMatchObject({ leave: 2.5, fromCalendar: 2.5, capacity: 5.25 });

    await runSync(fakeJira().make, fakeCalendar({}).make);
    expect(await person("Mayank Awasthi")).toMatchObject({ leave: 0, fromCalendar: 0, capacity: 7 });
  });

  it("counts the larger of the lead's leave and Calendar's, and no Calendar day on a holiday", async () => {
    const aman = (await viewerForEmail("aman@delightree.com"))!;
    await addHoliday(aman, { date: "2026-10-30", name: "Founders' Day" });
    await runSync(
      fakeJira().make,
      fakeCalendar({ "mayank@delightree.com": [{ start: { date: "2026-10-29" }, end: { date: "2026-10-31" } }] }).make,
    );
    // Only Thursday: Friday is a holiday already.
    expect(await person("Mayank Awasthi")).toMatchObject({ leave: 1, fromCalendar: 1 });

    const mayank = (await person("Mayank Awasthi")).id;
    await setLeave(aman, mayank, 432, 3);
    expect(await person("Mayank Awasthi")).toMatchObject({ leave: 3, fromCalendar: 1 });
    await setLeave(aman, mayank, 432, 0.5);
    expect(await person("Mayank Awasthi")).toMatchObject({ leave: 1, fromCalendar: 1 });
  });

  it("keeps someone's last days when their calendar fails, and reports a sync where every one fails", async () => {
    await runSync(
      fakeJira().make,
      fakeCalendar({ "mayank@delightree.com": [{ start: { date: "2026-10-29" }, end: { date: "2026-10-30" } }] }).make,
    );
    const failing = fakeCalendar({}, true);
    expect(await syncCalendarLeave(failing.make)).toMatch(/401 nope/);
    expect(await person("Mayank Awasthi")).toMatchObject({ fromCalendar: 1 });

    const result = await runSync(fakeJira().make, failing.make);
    expect(result).toMatchObject({ status: "failed", error: expect.stringMatching(/^Leave from Google Calendar/) });
    const [run] = await db.select().from(syncRuns).orderBy(desc(syncRuns.id)).limit(1);
    expect(run.status).toBe("failed");
  });

  it("goes on without Calendar when it is not set up", async () => {
    expect(await syncCalendarLeave(() => null)).toBeNull();
    expect(await db.select().from(calendarLeave)).toEqual([]);
  });
});

describe("Google Calendar client", () => {
  it("acts as each person with a signed token, then reads only their Out of office events, page by page", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const seen: { sub?: string; scope?: string; query?: URLSearchParams; auth?: string }[] = [];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url!, "http://x");
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/token") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const jwt = new URLSearchParams(body).get("assertion")!;
        const [head, claims, signature] = jwt.split(".");
        const ok = createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(publicKey, signature, "base64url");
        const c = JSON.parse(Buffer.from(claims, "base64url").toString());
        seen.push({ sub: c.sub, scope: c.scope });
        res.statusCode = ok ? 200 : 401;
        return res.end(JSON.stringify(ok ? { access_token: `t-${c.sub}` } : { error_description: "bad signature" }));
      }
      seen.push({ query: url.searchParams, auth: req.headers.authorization });
      const first = !url.searchParams.get("pageToken");
      res.end(
        JSON.stringify({
          items: [{ start: { date: first ? "2026-10-29" : "2026-11-02" }, end: { date: "2026-11-03" } }],
          ...(first && { nextPageToken: "p2" }),
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, r));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    try {
      const client = calendarClient(
        {
          client_email: "pod-cap@pod-cap.iam.gserviceaccount.com",
          private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
          token_uri: `${base}/token`,
        },
        base,
      );
      const events = await client.outOfOffice(
        "mayank@delightree.com",
        new Date("2026-10-26T00:00:00+05:30"),
        new Date("2026-11-07T00:00:00+05:30"),
      );
      expect(events.map((e) => e.start.date)).toEqual(["2026-10-29", "2026-11-02"]);
      expect(seen[0]).toEqual({
        sub: "mayank@delightree.com",
        scope: "https://www.googleapis.com/auth/calendar.events.readonly",
      });
      expect(seen[1].auth).toBe("Bearer t-mayank@delightree.com");
      expect(Object.fromEntries(seen[1].query!)).toMatchObject({
        eventTypes: "outOfOffice",
        singleEvents: "true",
        timeMin: "2026-10-25T18:30:00.000Z",
      });
      expect(seen[2].query!.get("pageToken")).toBe("p2");

      const wrongKey = calendarClient(
        {
          client_email: "x",
          private_key: generateKeyPairSync("rsa", { modulusLength: 2048 })
            .privateKey.export({ type: "pkcs8", format: "pem" })
            .toString(),
          token_uri: `${base}/token`,
        },
        base,
      );
      await expect(wrongKey.outOfOffice("aman@delightree.com", new Date(), new Date())).rejects.toThrow(
        "aman@delightree.com: 401 bad signature",
      );
    } finally {
      server.close();
    }
  });
});
