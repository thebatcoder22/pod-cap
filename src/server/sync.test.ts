import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { people, pods, syncRuns } from "@/db/schema";
import { resetDb } from "../../tests/db";
import { fakeJira } from "../../tests/fake-jira";
import dtpSprints from "../../tests/fixtures/dtp-board-267-sprints.json";
import { JiraError } from "./jira-client";
import { ForbiddenError } from "./permissions";
import { getPodPage } from "./pods";
import { saveJiraSettings } from "./settings";
import { getSprintView as sprintViewOfPod } from "./sprints";
import { getSyncStatus, runSync, syncNow } from "./sync";
import { viewerForEmail } from "./viewer";

const site = "https://delightree.atlassian.net";
// Jira POD option ids.
const ATLAS = "11229";
const VELOCITY = "11230";
const ROADMAP_1 = "11231";
const ROADMAP_2 = "11232";

// Views the pod with a Jira POD option.
const getSprintView = async (option: string, sprint?: string) => {
  const [pod] = await db.select({ id: pods.id }).from(pods).where(eq(pods.jiraPodOptionId, option));
  return sprintViewOfPod(pod.id, sprint);
};
const keys = async (pod: string, sprint?: string) => (await getSprintView(pod, sprint)).tickets.map((t) => t.key);

beforeEach(async () => {
  await resetDb();
  const aman = (await viewerForEmail("aman@delightree.com"))!;
  await saveJiraSettings(aman, { site, email: "aman@delightree.com", token: "t" });
});

describe("Jira sync", () => {
  it("pulls the board's sprints and shows a pod its plannable tickets, linked to Jira", async () => {
    expect(await runSync(fakeJira().make)).toEqual({ status: "succeeded" });

    const view = await getSprintView(ROADMAP_1);
    expect(view.sprints.map((s) => s.name)).toEqual([
      "Oct Spint 2",
      "ABC sprint",
      "DTP Q2 Sprint 3",
      "DTP April Sprint",
      "DTP Mar Sprint 2",
      "DTP Jan Sprint",
    ]);
    expect(view.sprint).toMatchObject({ id: 432, name: "Oct Spint 2", state: "future" });
    // DTP-4395 is filed under Velocity, but its Dev Owner Shahid is in RoadMap 1.
    expect(view.tickets.map((t) => t.key)).toEqual(["DTP-4395", "DTP-4820"]);
    expect(view.tickets[1]).toEqual({
      key: "DTP-4820",
      url: `${site}/browse/DTP-4820`,
      summary: "Assigned to me Views",
      type: "Story",
      status: "To Do",
      statusCategory: "new",
      priority: "Medium",
      assignee: null,
      devOwners: [],
      owners: [],
      epic: { key: "DTP-4819", summary: "Assigned to me Views", url: `${site}/browse/DTP-4819` },
      readyForProductionDate: null,
      estimates: {},
      effortSprints: 1,
    });
  });

  it("maps assignee, Dev Owners, priority and status from Jira's fields", async () => {
    await runSync(fakeJira().make);
    // The assignee and the Dev Owners all work on it.
    expect((await getSprintView(ROADMAP_1, "432")).tickets[0]).toMatchObject({
      key: "DTP-4395",
      assignee: { displayName: "Adhyayan Rathi" },
      owners: [
        { accountId: expect.any(String), displayName: "Adhyayan Rathi" },
        { accountId: expect.any(String), displayName: "Shahid Khan" },
      ],
      status: "In Requirement (With Product)",
      statusCategory: "indeterminate",
    });
    const { tickets } = await getSprintView(VELOCITY, "432");
    expect(tickets.map((t) => t.key)).toEqual(["DTP-4625"]);
    expect(tickets[0]).toMatchObject({
      owners: [{ displayName: "Rahul Saharan" }],
      priority: "High",
      status: "In-Dev",
      statusCategory: "indeterminate",
    });
  });

  it("reads the Ready for Production Date", async () => {
    const jira = fakeJira();
    const t = jira.issue("DTP-163");
    t.fields.customfield_11457 = { value: "RoadMap 2-Aman", id: "11232" };
    t.fields.customfield_10020 = [dtpSprints.values.find((s) => s.id === 432)];
    await runSync(jira.make);

    const [ticket] = (await getSprintView(ROADMAP_2, "432")).tickets;
    expect(ticket).toMatchObject({ key: "DTP-163", type: "Improvement", readyForProductionDate: "2026-07-02" });
    expect(ticket.devOwners).toHaveLength(7);
  });

  it("leaves out tickets created already done, but not ones done later", async () => {
    const jira = fakeJira();
    const done = { name: "Done", statusCategory: { key: "done" } };
    // Logged already done: resolved minutes after it was created.
    Object.assign(jira.issue("DTP-4820").fields, {
      status: done,
      created: "2026-10-26T16:45:56.971+0000",
      resolutiondate: "2026-10-26T16:52:10.000+0000",
    });
    // Done a week into the sprint.
    Object.assign(jira.issue("DTP-4395").fields, {
      status: done,
      created: "2026-10-14T08:17:00.000+0000",
      resolutiondate: "2026-10-22T13:56:00.000+0000",
    });
    await runSync(jira.make);
    expect(await keys(ROADMAP_1, "432")).toEqual(["DTP-4395"]);
  });

  it("ignores sub-tasks", async () => {
    const jira = fakeJira();
    // A sub-task that carries a POD value still never shows.
    jira.issue("DTP-4824").fields.customfield_11457 = { value: "RoadMap 1-Shikar", id: "11231" };
    await runSync(jira.make);
    expect(await keys(ROADMAP_1, "432")).toEqual(["DTP-4395", "DTP-4820"]);
  });

  it("defaults to the active sprint and lists it first", async () => {
    const jira = fakeJira();
    jira.sprints.find((s) => s.id === 332)!.state = "active";
    await runSync(jira.make);
    const view = await getSprintView(ROADMAP_1);
    expect(view.sprint?.name).toBe("ABC sprint");
    expect(view.sprints.map((s) => s.state)).toEqual(["active", "future", "closed", "closed", "closed", "closed"]);
  });

  it("falls back to the default for an unknown sprint", async () => {
    await runSync(fakeJira().make);
    expect((await getSprintView(ROADMAP_1, "999")).sprint?.id).toBe(432);
    expect((await getSprintView(ROADMAP_1, "nonsense")).sprint?.id).toBe(432);
  });

  it("shows a closed sprint's tickets, including ones carried over to a later sprint", async () => {
    const jira = fakeJira();
    jira.issue("DTP-1313").fields.customfield_11457 = { value: "Atlas", id: ATLAS };
    await runSync(jira.make);
    expect(await keys(ATLAS, "299")).toEqual(["DTP-1313"]);
    expect(await keys(ATLAS, "332")).toEqual(["DTP-1313"]);
  });

  it("is empty before the first sync", async () => {
    expect(await getSprintView(ROADMAP_1)).toMatchObject({ sprints: [], sprint: null, tickets: [] });
  });

  it("is idempotent", async () => {
    const jira = fakeJira();
    await runSync(jira.make);
    const first = await getSprintView(VELOCITY, "432");
    await runSync(jira.make);
    expect(await getSprintView(VELOCITY, "432")).toEqual(first);
  });

  it("moves tickets that changed pod or sprint, and drops ones gone from Jira", async () => {
    const jira = fakeJira();
    await runSync(jira.make);

    jira.issue("DTP-4820").fields.customfield_11457 = { value: "RoadMap 2-Aman", id: "11232" };
    jira.issue("DTP-4625").fields.customfield_10020 = null;
    jira.issues = jira.issues.filter((i) => i.key !== "DTP-4395");
    jira.sprints = jira.sprints.filter((s) => s.id !== 167);
    await runSync(jira.make);

    expect(await keys(ROADMAP_1, "432")).toEqual([]);
    expect(await keys(ROADMAP_2, "432")).toEqual(["DTP-4820"]);
    expect(await keys(VELOCITY, "432")).toEqual([]);
    expect((await getSprintView(VELOCITY)).sprints.map((s) => s.id)).not.toContain(167);
  });

  it("puts a ticket in its assignee's pod, whatever its POD field says, and on POD alone when nobody's assigned", async () => {
    const jira = fakeJira();
    const rahul = jira.issue("DTP-4625").fields.assignee;
    expect(rahul).toMatchObject({ displayName: "Rahul Saharan" });
    // Filed with no POD, as bulk-created tickets are; filed under another pod; and unassigned with no POD.
    jira.issue("DTP-4625").fields.customfield_11457 = null;
    jira.issue("DTP-4820").fields.assignee = rahul;
    jira.issue("DTP-4395").fields.assignee = null;
    jira.issue("DTP-4395").fields.customfield_10777 = null;
    jira.issue("DTP-4395").fields.customfield_11457 = null;
    await runSync(jira.make);

    expect(await keys(VELOCITY, "432")).toEqual(["DTP-4625", "DTP-4820"]);
    expect(await keys(ROADMAP_1, "432")).toEqual([]);
    expect(await keys(ATLAS, "432")).toEqual([]);
  });

  it("plans AS Tasks in a board sprint in their assignee's pod, leaving out their sub-tasks", async () => {
    const jira = fakeJira();
    const story = jira.issue("DTP-4625");
    // AS's shape: a Task with no POD and no Dev Owners, and a sub-task under it.
    const task = structuredClone(story);
    Object.assign(task, { id: "69900", key: "AS-19" });
    Object.assign(task.fields, {
      issuetype: { id: "10007", name: "Task", subtask: false },
      customfield_11457: null,
      customfield_10777: null,
    });
    const subtask = structuredClone(task);
    Object.assign(subtask, { id: "69901", key: "AS-20" });
    subtask.fields.issuetype = { id: "10008", name: "Sub-task", subtask: true };
    jira.issues.push(task, subtask);
    await runSync(jira.make);

    expect(await keys(VELOCITY, "432")).toEqual(["AS-19", "DTP-4625"]);
  });

  it("sizes a bug by its Original Estimate, as days of its first owner's main skill", async () => {
    const jira = fakeJira();
    const bug = jira.issue("DTP-4625");
    Object.assign(bug.fields, {
      issuetype: { id: "10004", name: "Bug", subtask: false },
      timeoriginalestimate: 2 * 8 * 3600,
    });
    // A bug with a skill estimate keeps it, and a story's Original Estimate counts for nothing.
    const estimated = structuredClone(bug);
    Object.assign(estimated, { id: "69902", key: "DTP-9001" });
    estimated.fields.customfield_11524 = 1; // BE Days
    const story = structuredClone(bug);
    Object.assign(story, { id: "69903", key: "DTP-9002" });
    story.fields.issuetype = { id: "10001", name: "Story", subtask: false };
    jira.issues.push(estimated, story);
    await runSync(jira.make);

    const [rahul] = await db
      .select({ skill: people.mainSkill })
      .from(people)
      .where(eq(people.jiraAccountId, (bug.fields.assignee as { accountId: string }).accountId));
    const { tickets } = await getSprintView(VELOCITY, "432");
    expect(tickets.map((t) => [t.key, t.estimates])).toEqual([
      ["DTP-4625", { [rahul.skill]: 2 }],
      ["DTP-9001", { BE: 1 }],
      ["DTP-9002", {}],
    ]);
  });

  it("puts a ticket whose assignee is in no pod in its first Dev Owner's pod, unless an owner is in its POD", async () => {
    const jira = fakeJira();
    const rahul = jira.issue("DTP-4625").fields.assignee;
    const outsider = { accountId: "a-adhyayan", displayName: "Adhyayan Rathi" };
    const roadmap1 = { value: "RoadMap 1-Shikar", id: ROADMAP_1 };
    // DTP-4740's shape: filed under RoadMap 1, nobody assigned, built by a Dev Owner from another pod.
    Object.assign(jira.issue("DTP-4820").fields, {
      assignee: null,
      customfield_10777: [outsider, rahul],
      customfield_11457: roadmap1,
    });
    // Assigned to someone in no pod, e.g. the PM, while a Dev Owner builds it.
    Object.assign(jira.issue("DTP-4395").fields, {
      assignee: outsider,
      customfield_10777: [rahul],
      customfield_11457: roadmap1,
    });
    await runSync(jira.make);

    // Owners in two pods: it stays in its POD, where Vaibhav is, rather than going to Rahul's, who is listed first.
    jira.issue("DTP-4687").fields.customfield_10020 = jira.issue("DTP-4820").fields.customfield_10020;
    await runSync(jira.make);

    expect(await keys(VELOCITY, "432")).toEqual(["DTP-4395", "DTP-4625", "DTP-4820"]);
    expect(await keys(ROADMAP_1, "432")).toEqual(["DTP-4687"]);
  });

  it("matches pods on the POD option id, so a renamed option still lands, under its new label", async () => {
    const jira = fakeJira();
    for (const i of jira.issues) {
      const pod = i.fields.customfield_11457 as { id: string; value: string } | null;
      if (pod?.id === ROADMAP_1) pod.value = "RoadMap 1-Someone";
    }
    await runSync(jira.make);
    expect(await keys(ROADMAP_1, "432")).toEqual(["DTP-4395", "DTP-4820"]);
    expect((await getPodPage("roadmap-1"))?.pod).toMatchObject({
      name: "RoadMap 1",
      jiraPodValue: "RoadMap 1-Someone",
    });
  });

  it("never runs two syncs at once", async () => {
    const jira = fakeJira();
    let release!: () => void;
    jira.gate = new Promise((r) => (release = r));

    const first = runSync(jira.make);
    await expect.poll(() => jira.searches).toBe(1);
    expect(await runSync(jira.make)).toEqual({ status: "skipped" });
    expect(await runSync(jira.make)).toEqual({ status: "skipped" });
    expect((await getSyncStatus()).running).toBe(true);

    release();
    expect(await first).toEqual({ status: "succeeded" });
    expect(jira.searches).toBe(1);
    expect(await getSyncStatus()).toMatchObject({ running: false, failure: null });
  });

  it("keeps one copy of a sprint or ticket that Jira returns on two pages", async () => {
    const jira = fakeJira();
    jira.sprints.push(structuredClone(jira.sprints[0]));
    jira.issues.push(structuredClone(jira.issue("DTP-4820")));
    expect(await runSync(jira.make)).toEqual({ status: "succeeded" });
    expect(await keys(ROADMAP_1, "432")).toEqual(["DTP-4395", "DTP-4820"]);
  });
});

describe("sync status", () => {
  it("records each run and reports the last success", async () => {
    expect(await getSyncStatus()).toEqual({ lastSuccessAt: null, failure: null, running: false });

    const before = new Date();
    await runSync(fakeJira().make);
    const status = await getSyncStatus();
    expect(status).toEqual({ lastSuccessAt: expect.any(Date), failure: null, running: false });
    expect(status.lastSuccessAt!.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  it("explains a failed sync and keeps the earlier data and success time", async () => {
    const jira = fakeJira();
    await runSync(jira.make);
    const { lastSuccessAt } = await getSyncStatus();

    jira.fail = new JiraError("unauthorized", "Jira answered 401 Unauthorized for /rest/agile/1.0/board/267/sprint.");
    expect(await runSync(jira.make)).toEqual({ status: "failed", error: expect.stringContaining("401") });

    const status = await getSyncStatus();
    expect(status.lastSuccessAt).toEqual(lastSuccessAt);
    expect(status.failure).toEqual({
      at: expect.any(Date),
      error: "Jira rejected the saved API token (401). The admin can replace it in Settings.",
    });
    expect(await keys(ROADMAP_1, "432")).toEqual(["DTP-4395", "DTP-4820"]);

    jira.fail = null;
    await runSync(jira.make);
    expect((await getSyncStatus()).failure).toBeNull();
  });

  it("rolls back a sync that fails part way through writing", async () => {
    const jira = fakeJira();
    await runSync(jira.make);
    jira.sprints.find((s) => s.id === 432)!.name = "Renamed sprint";
    jira.issue("DTP-4820").fields.summary = "Renamed";
    // The database refuses a ticket without a summary, after the sprints and earlier tickets are written.
    jira.issue("DTP-4841").fields.summary = null;

    expect(await runSync(jira.make)).toMatchObject({ status: "failed" });
    const view = await getSprintView(ROADMAP_1, "432");
    expect(view.sprint?.name).toBe("Oct Spint 2");
    expect(view.tickets.find((t) => t.key === "DTP-4820")?.summary).toBe("Assigned to me Views");
  });

  it("fails clearly when Jira is not connected", async () => {
    await resetDb();
    expect(await runSync(fakeJira().make)).toEqual({
      status: "failed",
      error: "Jira is not connected yet. The admin can connect it in Settings.",
    });
  });

  it("stops reporting a run that died mid-way once the next sync takes the lock", async () => {
    // What a function timeout leaves behind: a run that started and never finished.
    await db.insert(syncRuns).values({ startedAt: new Date(Date.now() - 60_000) });
    expect((await getSyncStatus()).running).toBe(true);

    await runSync(fakeJira().make);
    expect(await getSyncStatus()).toMatchObject({ running: false, failure: null });
  });

  it("lets any signed-in lead sync now, but not a signed-out caller", async () => {
    const rahul = await viewerForEmail("rahul@delightree.com");
    expect(await syncNow(rahul, fakeJira().make)).toEqual({ status: "succeeded" });
    await expect(syncNow(null, fakeJira().make)).rejects.toThrow(ForbiddenError);
  });
});
