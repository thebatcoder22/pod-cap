import { expect, test } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { leave, people, pods, tickets } from "../src/db/schema";
import { E2E_DATABASE_URL } from "../playwright.config";
import { signInAs } from "./sign-in-as";

// What a sync would link. Unlinked after, as the people spec confirms Rahul's account itself.
async function linkRahul(on: boolean) {
  const db = drizzle(E2E_DATABASE_URL);
  await db
    .update(people)
    .set({ jiraAccountId: on ? "a-rahul" : null })
    .where(eq(people.name, "Rahul Saharan"));
  await db.$client.end();
}
// Parked: in the sprint, but nobody is working on it. Here only, so other pods' numbers stay put.
async function parkTicket(on: boolean) {
  const db = drizzle(E2E_DATABASE_URL);
  if (on)
    await db.insert(tickets).values({
      key: "DTP-4630",
      summary: "Checklist audit trail",
      type: "Story",
      status: "On Hold",
      statusCategory: "new",
      priority: "Medium",
      podOptionId: "11230",
      sprintIds: [432],
      assignee: { accountId: "a-rahul", displayName: "Rahul Saharan" },
      devOwners: [],
      epicKey: "DTP-4640",
      epicSummary: "Checklist audits",
      estimates: { BE: 3 },
    });
  else await db.delete(tickets).where(eq(tickets.key, "DTP-4630"));
  await db.$client.end();
}
// Unestimated tickets on three more epics: more epics than a cell shows, without booking Rahul any days.
const extra = ["Audit export", "Audit filters", "Audit retention"];
async function moreEpics(on: boolean) {
  const db = drizzle(E2E_DATABASE_URL);
  const keys = extra.map((_, i) => `DTP-465${i}`);
  if (on)
    await db.insert(tickets).values([
      ...extra.map((summary, i) => ({
        key: keys[i],
        summary,
        type: "Story",
        status: "In Progress",
        statusCategory: "indeterminate" as const,
        priority: "Medium",
        podOptionId: "11230",
        sprintIds: [432],
        assignee: { accountId: "a-rahul", displayName: "Rahul Saharan" },
        devOwners: [],
        epicKey: `DTP-466${i}`,
        epicSummary: summary,
        estimates: {},
      })),
      // Checklists v2 started in the sprint before, so it runs on into Oct Spint 2.
      {
        key: "DTP-4653",
        summary: "Checklist templates",
        type: "Story",
        status: "Done",
        statusCategory: "done" as const,
        priority: "Medium",
        podOptionId: "11230",
        sprintIds: [332],
        assignee: { accountId: "a-rahul", displayName: "Rahul Saharan" },
        devOwners: [],
        epicKey: "DTP-4610",
        epicSummary: "Checklists v2",
        estimates: {},
      },
    ]);
  else await db.delete(tickets).where(inArray(tickets.key, [...keys, "DTP-4653"]));
  await db.$client.end();
}
test.beforeEach(() => Promise.all([linkRahul(true), parkTicket(true), moreEpics(true)]));
test.afterEach(() => Promise.all([linkRahul(false), parkTicket(false), moreEpics(false)]));

test("product sees who works on what across every pod, week by week, then opens a pod's calendar", async ({ page }) => {
  await signInAs(page, "aman@delightree.com");
  await page.getByRole("link", { name: "Bandwidth" }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await page.goto("/calendar?from=2026-10-21");
  await expect(page.getByRole("heading", { name: "19 Oct - 8 Jan" })).toBeVisible();

  // Oct Spint 2 holds the weeks of 26 Oct and 2 Nov; nothing is planned after it.
  await expect(page.getByRole("columnheader", { name: "Oct Spint 2" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Week of 2 Nov" })).toBeVisible();
  const rahul = page.getByRole("row", { name: /^Rahul Saharan/ });
  // Rahul's 16.5 BE days on Checklists v2 against his 7 plannable days.
  await expect(rahul.getByText("Checklists v2")).toBeVisible();
  await expect(rahul.getByLabel("16.5 of 7 days booked")).toBeVisible();
  // His On Hold ticket books none of his days, here or on the pod calendar below.
  await expect(rahul.getByText("Checklist audits")).toHaveCount(0);
  // An epic running through back-to-back sprints is one chip across them.
  const sprint = (await page.getByRole("columnheader", { name: "Oct Spint 2" }).boundingBox())!;
  const run = (await rahul.getByText("Checklists v2", { exact: true }).boundingBox())!;
  expect(run.x).toBeLessThan(sprint.x);
  expect(run.x + run.width).toBeGreaterThan(sprint.x + sprint.width / 2);
  // Past three epics the rest fold into "+N more", which opens to show them.
  await rahul.getByText(/^\+\d+ more$/).click();
  for (const epic of ["Checklists v2", ...extra]) await expect(rahul.getByText(epic, { exact: true })).toBeVisible();
  await rahul.getByText("Show less").click();
  await expect(rahul.getByText(/^\+\d+ more$/)).toBeVisible();
  // Manish has no Jira account linked, so nothing of his is booked.
  await expect(page.getByRole("row", { name: /^Manish Bisht/ }).getByText("7d free", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Later weeks" }).click();
  await expect(page).toHaveURL(/\/calendar\?from=2026-11-30$/);

  // Each pod's own sheet is a click away: only its people, and links back.
  await page.goto("/calendar?from=2026-10-19");
  await page.getByRole("table").getByRole("link", { name: "Velocity", exact: true }).click();
  await expect(page).toHaveURL(/\/pods\/velocity\/calendar$/);
  await expect(page.getByRole("heading", { name: "Velocity bandwidth" })).toBeVisible();
  await page.goto("/pods/velocity/calendar?from=2026-10-19");
  await expect(page.getByRole("row", { name: /^Rahul Saharan/ }).getByLabel("16.5 of 7 days booked")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /^Support/ })).toHaveCount(0);
  await page.getByRole("link", { name: "By tickets" }).click();
  await expect(page).toHaveURL(/\/pods\/velocity\/calendar\?from=2026-10-19&by=tickets$/);
  await expect(page.getByText("Rebuild the location picker")).toHaveCount(0);
  await page.screenshot({ path: "test-results/pod-bandwidth.png" });
  await page.getByRole("link", { name: "See every pod's bandwidth" }).click();
  await expect(page).toHaveURL(/\/calendar$/);

  // The pod page links to it.
  await page.goto("/pods/velocity");
  await page.getByRole("main").getByRole("link", { name: "Bandwidth", exact: true }).click();
  await expect(page).toHaveURL(/\/pods\/velocity\/calendar$/);
});

test("product sees who is on leave in each sprint, with it taken out of their free days", async ({ page }) => {
  const db = drizzle(E2E_DATABASE_URL);
  const [manish] = await db.select({ id: people.id }).from(people).where(eq(people.name, "Manish Bisht"));
  await db.insert(leave).values({ personId: manish.id, sprintId: 432, days: 2 });
  try {
    await signInAs(page, "aman@delightree.com");
    await page.goto("/calendar?from=2026-10-19");
    const row = page.getByRole("row", { name: /^Manish Bisht/ });
    // 8 of his 10 working days left in Oct Spint 2, at 70%.
    await expect(row.getByText("5.6d free", { exact: true })).toBeVisible();
    await expect(row.getByTitle("On leave 2 days in this sprint")).toHaveText("2d leave");
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/bandwidth-leave.png", animations: "disabled" });
  } finally {
    await db.delete(leave).where(eq(leave.personId, manish.id));
    await db.$client.end();
  }
});

test("product rearranges the sheet by role, with mobile people marked in Settings", async ({ page }) => {
  await signInAs(page, "aman@delightree.com");
  await page.goto("/settings");
  const manish = page
    .getByRole("region", { name: "Velocity" })
    .getByRole("listitem")
    .filter({ hasText: "Manish Bisht" });
  await manish.getByLabel("Mobile").check();
  await expect(page.getByText("Manish Bisht shows under Mobile on the bandwidth sheet.")).toBeVisible();

  await page.goto("/calendar?from=2026-10-21");
  await page.getByRole("link", { name: "By role" }).click();
  await expect(page).toHaveURL(/\/calendar\?from=2026-10-19&by=role$/);
  const role = (name: string) =>
    page.locator("tbody").filter({ has: page.getByRole("columnheader", { name: new RegExp(`^${name} \\d+$`) }) });
  await expect(role("Mobile").getByRole("row", { name: /^Manish Bisht/ })).toContainText("7d free");
  await expect(role("Frontend").getByRole("row", { name: /^Manish Bisht/ })).toHaveCount(0);
  await expect(
    role("Backend")
      .getByRole("row", { name: /^Rahul Saharan/ })
      .getByLabel("16.5 of 7 days booked"),
  ).toBeVisible();
  // Someone in two pods shows once, with both pods' days.
  const shadab = page.getByRole("row", { name: /^Shadab Anjum/ });
  await expect(shadab).toHaveCount(1);
  await expect(shadab).toContainText("Velocity and Support");
  await expect(shadab).toContainText("7d free");

  // Moving through the weeks keeps the grouping, and By pod goes back.
  await page.getByRole("link", { name: "Later weeks" }).click();
  await expect(page).toHaveURL(/\/calendar\?from=2026-11-30&by=role$/);
  await page.getByRole("link", { name: "By pod" }).click();
  await expect(page).toHaveURL(/\/calendar\?from=2026-11-30$/);

  await page.goto("/settings");
  await manish.getByLabel("Mobile").uncheck();
  await expect(page.getByText("Manish Bisht shows under Frontend on the bandwidth sheet.")).toBeVisible();
});

test("product picks a few people and tickets to see side by side", async ({ page }) => {
  await signInAs(page, "aman@delightree.com");
  await page.goto("/calendar?from=2026-10-21");
  const search = page.getByRole("combobox", { name: "Search PMs, people or tickets" });
  const rows = page.locator("tbody th[scope=row]");

  // Typing narrows the list; Enter picks the first match, a click picks any other.
  await search.fill("sahar");
  await search.press("Enter");
  await expect(page).toHaveURL(/people=\d+$/);
  await search.fill("man");
  await page.getByRole("option", { name: "Manish Bisht" }).click();
  await expect(page).toHaveURL(/people=\d+,\d+$/);
  await expect(rows).toHaveCount(2);
  for (const name of ["Rahul Saharan", "Manish Bisht"]) await expect(rows.filter({ hasText: name })).toHaveCount(1);
  await expect(page.getByRole("row", { name: /^Rahul Saharan/ }).getByLabel("16.5 of 7 days booked")).toBeVisible();
  await page.screenshot({ path: "test-results/bandwidth-people.png" });

  // The pick stays as the weeks move, and Backspace takes the last one off.
  await page.getByRole("link", { name: "Later weeks" }).click();
  await expect(page).toHaveURL(/from=2026-11-30&people=\d+,\d+$/);
  await search.press("Backspace");
  await expect(rows).toHaveText([/^Rahul Saharan/]);
  await page.getByRole("button", { name: "Show everyone" }).click();
  await expect(page).toHaveURL(/\/calendar\?from=2026-11-30$/);

  // A ticket, by key or title, shows the people on it.
  await page.goto("/calendar?from=2026-10-21");
  await search.fill("reminders for location");
  await page.getByRole("option", { name: /DTP-4625/ }).click();
  await expect(page).toHaveURL(/tickets=DTP-4625$/);
  await expect(rows).toHaveText([/^Rahul Saharan/]);
  await search.fill("check");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.screenshot({ path: "test-results/bandwidth-search.png" });
});

test("product sees each sprint's tickets with their FE, BE and mobile devs, for the people picked", async ({
  page,
}) => {
  await signInAs(page, "aman@delightree.com");
  await page.goto("/calendar?from=2026-10-21");
  await page.getByRole("link", { name: "By tickets" }).click();
  await expect(page).toHaveURL(/by=tickets/);
  for (const name of ["Ticket", "FE dev", "BE dev", "Mobile dev"])
    await expect(page.getByRole("columnheader", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /^Oct Spint 2/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "By tickets" })).toHaveAttribute("aria-current", "page");
  await page.waitForTimeout(600);
  await page.screenshot({ path: "test-results/bandwidth-tickets.png", fullPage: true });

  // Picking someone keeps only their tickets, and the tab stays as the weeks move.
  const search = page.getByRole("combobox", { name: "Search PMs, people or tickets" });
  await search.fill("sahar");
  await search.press("Enter");
  await expect(page).toHaveURL(/by=tickets.*people=\d+/);
  const rows = page.locator("tbody tr:has(td)");
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) await expect(row).toContainText("Rahul Saharan");
  await search.fill("dtp-4702");
  await search.press("Enter");
  await expect(page).toHaveURL(/people=\d+&tickets=DTP-4702/);
  await expect(page.getByRole("row", { name: /^DTP-4702/ })).toBeVisible();
  await page.getByRole("link", { name: "Later weeks" }).click();
  await expect(page).toHaveURL(/by=tickets/);
});

test("anyone picks a PM to see only their pods, with the PM shown on each pod and ticket", async ({ page }) => {
  const db = drizzle(E2E_DATABASE_URL);
  await db.update(pods).set({ pmName: "Ishita Rao" }).where(eq(pods.slug, "velocity"));
  try {
    await signInAs(page, "aman@delightree.com");
    await page.goto("/calendar?from=2026-10-19");
    await expect(page.getByRole("columnheader", { name: /^Velocity.*PM Ishita Rao/ })).toBeVisible();
    const search = page.getByRole("combobox", { name: "Search PMs, people or tickets" });
    // PMs and people sit under their own headings, and each PM names their pods.
    await search.fill("a");
    await expect(page.getByRole("option", { name: "Ishita Rao Velocity" })).toBeVisible();
    await page.screenshot({ path: "test-results/bandwidth-search.png", animations: "disabled" });
    await search.fill("ishita");
    await page.getByRole("option", { name: "Ishita Rao" }).click();
    await expect(page).toHaveURL(/pms=Ishita\+Rao/);
    await expect(page.getByRole("columnheader", { name: /^Velocity/ })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: /^Support/ })).toHaveCount(0);
    await page.getByRole("link", { name: "By tickets" }).click();
    await expect(page.getByText("Rebuild the location picker")).toHaveCount(0);
    await expect(page.getByRole("row", { name: /^DTP-4625/ })).toContainText("PM Ishita Rao");
    await page.screenshot({ path: "test-results/bandwidth-pm.png" });
  } finally {
    await db.update(pods).set({ pmName: null }).where(eq(pods.slug, "velocity"));
    await db.$client.end();
  }
});
