import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { pods, snapshots, sprints, type SnapshotKind } from "@/db/schema";
import { getCapacitySheet } from "./capacity";
import { planSnapshot } from "./planning";
import { getPodPage } from "./pods";
import { getSprintView } from "./sprints";

type Sprint = typeof sprints.$inferSelect;

/**
 * Freezes one pod's capacity and commitment in a sprint, and at close what got done. Overwrites an earlier one. Kept as history, though
 * nothing shows it since the Trends page went.
 */
async function snapshotPod(slug: string, sprint: Sprint, kind: SnapshotKind) {
  const page = (await getPodPage(slug))!;
  const view = await getSprintView(page.pod.id, String(sprint.id));
  const sheet = await getCapacitySheet(page, sprint, view.tickets);
  const rows = planSnapshot(kind, sheet.commitment.skills, sheet.load.counted).map((k) => ({
    ...k,
    podId: page.pod.id,
    sprintId: sprint.id,
    sprintName: sprint.name,
    sprintStartDate: sprint.startDate,
    sprintEndDate: sprint.endDate,
    kind,
  }));
  await db
    .insert(snapshots)
    .values(rows)
    .onConflictDoUpdate({
      target: [snapshots.podId, snapshots.sprintId, snapshots.kind, snapshots.skill],
      set: {
        sprintName: sql`excluded.sprint_name`,
        sprintStartDate: sql`excluded.sprint_start_date`,
        sprintEndDate: sql`excluded.sprint_end_date`,
        capacity: sql`excluded.capacity`,
        committed: sql`excluded.committed`,
        completed: sql`excluded.completed`,
        takenAt: sql`now()`,
      },
    });
}

/**
 * Every pod's snapshot of a sprint, as the sync takes them when it sees the sprint start or close. One pod failing
 * does not stop the others; the names of those that failed come back.
 */
export async function snapshotAllPods(sprintId: number, kind: SnapshotKind) {
  const [sprint] = await db.select().from(sprints).where(eq(sprints.id, sprintId));
  const all = await db.select({ slug: pods.slug, name: pods.name }).from(pods).where(eq(pods.archived, false));
  const failed: string[] = [];
  for (const { slug, name } of all) await snapshotPod(slug, sprint, kind).catch(() => failed.push(name));
  return failed;
}
