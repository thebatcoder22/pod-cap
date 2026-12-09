import { and, desc, eq, isNotNull, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  epics,
  people,
  pods,
  SKILLS,
  sprints,
  syncRuns,
  tickets,
  type Estimates,
  type JiraUser,
  type Skill,
  type SnapshotKind,
  type StatusCategory,
} from "@/db/schema";
import { syncCalendarLeave } from "./calendar-leave";
import type { MakeCalendarClient } from "./google-calendar";
import { createJiraClient, JiraError, type JiraField, type JiraIssue, type MakeJiraClient } from "./jira-client";
import { linkJiraAccounts } from "./people";
import { ForbiddenError } from "./permissions";
import { loadJiraCredentials, ValidationError } from "./settings";
import { snapshotAllPods } from "./snapshots";
import type { Viewer } from "./viewer";

export const BOARD_ID = 267;
const EPIC = "Epic";
// Jira's Bug screen has no skill estimate fields, so a bug is sized with Original Estimate instead.
const BUG_TYPES = ["Bug", "Prod Bug"];
// ponytail: Jira's default working day; read /rest/api/3/configuration/timetracking/options (needs admin) if the
// site ever changes it.
const JIRA_DAY_SECONDS = 8 * 60 * 60;
// Task is AS's type; DTP has none.
const PLANNABLE_TYPES = ["Story", "Improvement", "Tech Story", "Task", "Bug", "Prod Bug", "Dev Custom Task"];
// AS is the AI SDLC project; it shares DTP's custom fields and board 267's sprints. "AS" is a JQL keyword, so quoted.
// Epics come in the same search: they carry the POD and Ready for Production Date fields too.
const JQL = `project in (DTP, "AS") AND issuetype in (${[...PLANNABLE_TYPES, EPIC].map((t) => `"${t}"`).join(", ")})`;
// The site's custom field ids, shared by DTP and AS,, verified against the live project (see spec/implementation-decisions.md "Jira mapping").
const FIELD = {
  pod: "customfield_11457",
  devOwners: "customfield_10777",
  sprint: "customfield_10020",
  readyForProduction: "customfield_10946",
  // A select of "1 Sprint" to "7 Sprints".
  effort: "customfield_10947",
} as const;
const FIELDS = [
  "summary",
  "issuetype",
  "status",
  "priority",
  "assignee",
  "parent",
  "created",
  "resolutiondate",
  "timeoriginalestimate",
  ...Object.values(FIELD),
];
// ponytail: resolved this soon after being created means it was logged already done. Jira's changelog would tell
// for sure, at a request per ticket.
const LOGGED_DONE_WITHIN = 60 * 60 * 1000;

// The Jira field holding each skill's estimate, by its name on DTP.
const ESTIMATE_FIELD: Record<Skill, string> = {
  FE: "FE Days",
  BE: "BE Days",
  Data: "Data Eng Days",
  AI: "AI Eng Days",
  // Not on DTP yet: until the Jira admin adds it, DevOps work is planned with manual items.
  DevOps: "DevOps Days",
};

/** Estimate fields by skill, found by name, so a field the Jira admin adds later counts without a code change. */
export function estimateFields(fields: JiraField[]) {
  const ids = new Map<Skill, string>();
  for (const skill of SKILLS) {
    const field = fields.find((f) => f.name === ESTIMATE_FIELD[skill] && f.schema?.type === "number");
    if (field) ids.set(skill, field.id);
  }
  return ids;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type SyncResult = { status: "succeeded" } | { status: "skipped" } | { status: "failed"; error: string };

/** "Sync with Jira": any signed-in lead may pull from Jira. */
export async function syncNow(viewer: Viewer | null, makeClient?: MakeJiraClient) {
  if (!viewer) throw new ForbiddenError("Sign in to sync with Jira.");
  return runSync(makeClient);
}

/**
 * Pulls every sprint on the board and every plannable DTP and AS ticket and epic, replacing the previous copy,
 * then everyone's Out of office from Google Calendar, which goes ahead even when Jira fails.
 * Shared by the daily cron and "Sync with Jira". Returns "skipped" when another sync holds the lock.
 * A sprint seen going from future to active gets a start snapshot for every pod, and one seen closing a close one.
 */
export async function runSync(
  makeClient: MakeJiraClient = createJiraClient,
  makeCalendar?: MakeCalendarClient,
): Promise<SyncResult> {
  const { result, runId, changes } = await pullAndDiff(makeClient);
  if (result.status === "skipped") return result;
  // Before the snapshots, so a sprint's start snapshot has its leave.
  const calendar = await syncCalendarLeave(makeCalendar);
  // Snapshots read the synced data, so they wait until it is committed. The next sync sees no change to retry
  // a failed one, so it is reported, and the admin takes it on the pod's Trends page.
  const missed: string[] = [];
  for (const { sprint, kind } of changes) {
    const failed = await snapshotAllPods(sprint.id, kind);
    if (failed.length) missed.push(`the ${kind} snapshot of ${sprint.name} for ${failed.join(", ")}`);
  }
  if (!missed.length && !calendar) return result;
  const error = [
    result.status === "failed" && result.error,
    missed.length && `Synced, but ${missed.join(" and ")} failed. The admin can take it on the pod's Trends page.`,
    calendar && `Leave from Google Calendar was not updated: ${calendar}`,
  ]
    .filter(Boolean)
    .join(" ");
  await db.update(syncRuns).set({ status: "failed", error }).where(eq(syncRuns.id, runId!));
  return { status: "failed", error };
}

type SprintChange = { sprint: { id: number; name: string }; kind: SnapshotKind };

async function pullAndDiff(makeClient: MakeJiraClient) {
  // A transaction-scoped lock is released however the run ends, and works through Neon's pooler.
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext('jira-sync')) as locked`,
    );
    if (!rows[0].locked) return { result: { status: "skipped" } as SyncResult, runId: null, changes: [] };

    // Holding the lock means any run still marked running was cut off (e.g. by a function timeout).
    await tx
      .update(syncRuns)
      .set({ status: "failed", finishedAt: syncRuns.startedAt, error: "Stopped before it finished." })
      .where(eq(syncRuns.status, "running"));
    // Written outside the transaction so the page can show the run while it is in flight.
    const [run] = await db.insert(syncRuns).values({}).returning({ id: syncRuns.id });

    let result: SyncResult;
    let changes: SprintChange[] = [];
    try {
      const creds = await loadJiraCredentials();
      if (!creds) throw new ValidationError("Jira is not connected yet. The admin can connect it in Settings.");
      const jira = makeClient(creds);
      const estimateIds = estimateFields(await jira.listFields());
      const [pagedSprints, pagedIssues] = await Promise.all([
        jira.listSprints(BOARD_ID),
        jira.searchIssues(JQL, [...FIELDS, ...estimateIds.values()]),
      ]);

      // Jira's pages can overlap when data changes mid-sync; keep one copy of each.
      const boardSprints = [...new Map(pagedSprints.map((s) => [s.id, s])).values()];
      const issues = [...new Map(pagedIssues.map((i) => [i.key, i])).values()];

      // The first sync has nothing to compare against, so it snapshots nothing. After that, a sprint created and
      // started between two syncs still gets its start snapshot.
      const before = new Map(
        (await tx.select({ id: sprints.id, state: sprints.state }).from(sprints)).map((s) => [s.id, s.state]),
      );
      changes = boardSprints.flatMap((s): SprintChange[] => {
        const was = before.get(s.id);
        if ((was === "future" || (!was && before.size)) && s.state === "active") return [{ sprint: s, kind: "start" }];
        if (was && was !== "closed" && s.state === "closed") return [{ sprint: s, kind: "close" }];
        return [];
      });

      // A savepoint, so a failed write leaves the previous sync's data in place.
      await tx.transaction(async (w) => {
        const sprintRows = boardSprints.map((s) => ({
          id: s.id,
          name: s.name,
          state: s.state,
          startDate: toDate(s.startDate),
          endDate: toDate(s.endDate),
          completeDate: toDate(s.completeDate),
        }));
        if (sprintRows.length) {
          await w
            .insert(sprints)
            .values(sprintRows)
            .onConflictDoUpdate({
              target: sprints.id,
              set: {
                name: sql`excluded.name`,
                state: sql`excluded.state`,
                startDate: sql`excluded.start_date`,
                endDate: sql`excluded.end_date`,
                completeDate: sql`excluded.complete_date`,
              },
            });
        }
        await w.delete(sprints).where(
          sprintRows.length
            ? notInArray(
                sprints.id,
                sprintRows.map((s) => s.id),
              )
            : undefined,
        );

        // ponytail: full replace of ~3k rows on each sync; switch to upserts if other tables start referencing tickets.
        await w.delete(tickets);
        const rows = issues.filter(isPlannable).map((i) => toTicket(i, estimateIds));
        for (let i = 0; i < rows.length; i += 500) await w.insert(tickets).values(rows.slice(i, i + 500));
        await w.delete(epics);
        const epicRows = issues.filter((i) => fieldsOf(i).issuetype.name === EPIC).map(toEpic);
        if (epicRows.length) await w.insert(epics).values(epicRows);
        // Pods match on option ids, so a renamed POD option keeps working; this keeps the label leads see current.
        const podLabels = new Map(
          issues.flatMap((i) => {
            const pod = fieldsOf(i)[FIELD.pod];
            return pod ? [[pod.id, pod.value]] : [];
          }),
        );
        for (const [id, value] of podLabels) {
          await w.update(pods).set({ jiraPodValue: value }).where(eq(pods.jiraPodOptionId, id));
        }
        await linkJiraAccounts(w);
        // After linking, so an owner first seen in this sync has their skill.
        await sizeBugs(w, issues.filter(isPlannable), estimateIds);
      });
      result = { status: "succeeded" };
    } catch (e) {
      result = { status: "failed", error: describe(e) };
      changes = [];
    }

    await tx
      .update(syncRuns)
      .set({
        status: result.status === "succeeded" ? "succeeded" : "failed",
        finishedAt: new Date(),
        error: result.status === "failed" ? result.error : null,
      })
      .where(eq(syncRuns.id, run.id));
    return { result, runId: run.id, changes };
  });
}

export type SyncStatus = {
  lastSuccessAt: Date | null;
  /** The latest finished run, when it failed. */
  failure: { at: Date; error: string } | null;
  running: boolean;
};

export async function getSyncStatus(): Promise<SyncStatus> {
  const [[success], [latest], [running]] = await Promise.all([
    db
      .select({ at: syncRuns.finishedAt })
      .from(syncRuns)
      .where(eq(syncRuns.status, "succeeded"))
      .orderBy(desc(syncRuns.finishedAt))
      .limit(1),
    db.select().from(syncRuns).where(isNotNull(syncRuns.finishedAt)).orderBy(desc(syncRuns.finishedAt)).limit(1),
    db.select({ id: syncRuns.id }).from(syncRuns).where(eq(syncRuns.status, "running")).limit(1),
  ]);
  return {
    lastSuccessAt: success?.at ?? null,
    failure: latest?.status === "failed" ? { at: latest.finishedAt!, error: latest.error ?? "Unknown error." } : null,
    running: Boolean(running),
  };
}

// ---- Mapping Jira's issue JSON ----

type Named = { name: string };
type IssueFields = {
  summary: string;
  issuetype: Named & { subtask: boolean };
  status: Named & { statusCategory: { key: StatusCategory } };
  priority: Named | null;
  assignee: JiraUser | null;
  parent?: { key: string; fields: { summary: string; issuetype: Named } };
  [FIELD.pod]: { id: string; value: string } | null;
  [FIELD.devOwners]: JiraUser[] | null;
  [FIELD.sprint]: { id: number }[] | null;
  [FIELD.readyForProduction]: string | null;
  [FIELD.effort]?: { value: string } | null;
  created?: string;
  resolutiondate?: string | null;
  /** Seconds. */
  timeoriginalestimate?: number | null;
};

const fieldsOf = (issue: JiraIssue) => issue.fields as IssueFields;

function isPlannable(issue: JiraIssue) {
  const { issuetype } = fieldsOf(issue);
  return !issuetype.subtask && PLANNABLE_TYPES.includes(issuetype.name);
}

const user = (u: JiraUser): JiraUser => ({
  accountId: u.accountId,
  displayName: u.displayName,
  ...(u.emailAddress ? { emailAddress: u.emailAddress } : {}),
});

function toTicket(issue: JiraIssue, estimateIds: Map<Skill, string>): typeof tickets.$inferInsert {
  const f = fieldsOf(issue);
  const estimates: Estimates = {};
  for (const [skill, id] of estimateIds) {
    const days = issue.fields[id];
    // Jira number fields are null when empty; 0 is a real estimate.
    if (typeof days === "number" && days >= 0) estimates[skill] = days;
  }
  const epic = f.parent?.fields.issuetype.name === EPIC ? f.parent : null;
  return {
    key: issue.key,
    summary: f.summary,
    type: f.issuetype.name,
    status: f.status.name,
    statusCategory: f.status.statusCategory.key,
    priority: f.priority?.name ?? null,
    podOptionId: f[FIELD.pod]?.id ?? null,
    sprintIds: (f[FIELD.sprint] ?? []).map((s) => s.id),
    assignee: f.assignee ? user(f.assignee) : null,
    devOwners: (f[FIELD.devOwners] ?? []).map(user),
    epicKey: epic?.key ?? null,
    epicSummary: epic?.fields.summary ?? null,
    readyForProductionDate: f[FIELD.readyForProduction] ?? null,
    estimates,
    effortSprints: Math.max(1, parseInt(f[FIELD.effort]?.value ?? "", 10) || 1),
    loggedDone:
      f.status.statusCategory.key === "done" &&
      !!f.created &&
      !!f.resolutiondate &&
      Date.parse(f.resolutiondate) - Date.parse(f.created) < LOGGED_DONE_WITHIN,
  };
}

/**
 * A bug's Original Estimate as days of its first owner's main skill (the assignee, then the Dev Owners), when it
 * has no skill estimates. A bug none of whose owners is in the platform stays unestimated.
 */
async function sizeBugs(w: Tx, issues: JiraIssue[], estimateIds: Map<Skill, string>) {
  const bugs = issues.flatMap((i) => {
    const f = fieldsOf(i);
    const days = (f.timeoriginalestimate ?? 0) / JIRA_DAY_SECONDS;
    const estimated = [...estimateIds.values()].some((id) => typeof i.fields[id] === "number");
    return BUG_TYPES.includes(f.issuetype.name) && days > 0 && !estimated
      ? [{ key: i.key, owners: [f.assignee, ...(f[FIELD.devOwners] ?? [])], days }]
      : [];
  });
  if (!bugs.length) return;
  const skills = new Map(
    (
      await w
        .select({ accountId: people.jiraAccountId, skill: people.mainSkill })
        .from(people)
        .where(and(eq(people.active, true), isNotNull(people.jiraAccountId)))
    ).map((p) => [p.accountId, p.skill]),
  );
  for (const bug of bugs) {
    const skill = bug.owners.map((o) => o && skills.get(o.accountId)).find(Boolean);
    if (skill)
      await w
        .update(tickets)
        .set({ estimates: { [skill]: bug.days } })
        .where(eq(tickets.key, bug.key));
  }
}

function toEpic(issue: JiraIssue): typeof epics.$inferInsert {
  const f = fieldsOf(issue);
  return {
    key: issue.key,
    summary: f.summary,
    status: f.status.name,
    statusCategory: f.status.statusCategory.key,
    podOptionId: f[FIELD.pod]?.id ?? null,
    readyForProductionDate: f[FIELD.readyForProduction] ?? null,
    sprintIds: (f[FIELD.sprint] ?? []).map((s) => s.id),
    devOwners: (f[FIELD.devOwners] ?? []).map(user),
  };
}

const toDate = (iso?: string) => (iso ? new Date(iso) : null);

/** The reason shown on the failed-sync banner. */
function describe(e: unknown): string {
  if (e instanceof JiraError) {
    if (e.kind === "unauthorized")
      return "Jira rejected the saved API token (401). The admin can replace it in Settings.";
    if (e.kind === "forbidden") return `The Jira account cannot read DTP, AS or board ${BOARD_ID} (403). ${e.message}`;
    return e.message;
  }
  if (e instanceof ValidationError) return e.message;
  return `Unexpected error: ${e instanceof Error ? e.message : String(e)}`;
}
