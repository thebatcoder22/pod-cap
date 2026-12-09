import "dotenv/config";
// One-off: the Dec 7 theme pods from the CTO's retro deck. Creates the five pods with their PMs, adds the two new hires,
// moves everyone at 100%, allowlists the PMs and archives the old pods, keeping their history.
// Dry run by default: prints what it would do and rolls back. Pass --apply to commit. Safe to run twice.
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { db } from "../src/db";
import { allowlist, people, podMembers, pods, type Skill } from "../src/db/schema";

const PODS: { name: string; slug: string; pm?: [name: string, email: string]; members: string[] }[] = [
  {
    name: "Platform",
    slug: "platform",
    pm: ["Sonali Sethi", "sonali@delightree.com"],
    members: ["Rahul Saharan", "Vaibhav Pal", "Shahid Khan"],
  },
  { name: "Reliability", slug: "reliability", members: ["Shadab Anjum", "Nanagoud", "Shashwat Mohite"] },
  {
    name: "Data trust",
    slug: "data-trust",
    pm: ["Adhyayan Rathi", "adhyayan@delightree.com"],
    members: ["Rahul Lanjewar", "Muthaiyan Mani", "Manish Bisht"],
  },
  {
    name: "Right person",
    slug: "right-person",
    pm: ["Nilesh Godle", "nilesh@delightree.com"],
    members: ["Aman Tyagi", "Divyanshu", "Saikrishna Kotagiri"],
  },
  {
    name: "Canopy",
    slug: "canopy",
    pm: ["Tanishq Gulati", "tanishq@delightree.com"],
    members: [
      "Abdullah Ghani",
      "Akhilesh Mourya",
      "Abhay Sharma",
      "Meenakshi",
      "Nikhil Allamsetti",
      "Shikhar Seth",
      "Mayank Awasthi",
      "Hrishikesh Pujari",
      "Kalpan Punamiya",
      "Akash Singh",
    ],
  },
];

// New hires, matched by Jira account so a sync that already brought them in is reused.
const NEW_HIRES: { name: string; skill: Skill; jiraAccountId: string }[] = [
  { name: "Meenakshi", skill: "FE", jiraAccountId: "712020:796c0d24-0822-49e4-b3ad-2e1ff5c376b3" },
  { name: "Nikhil Allamsetti", skill: "BE", jiraAccountId: "712020:b42d4efb-50ee-40b6-aa12-4119ec24bb10" },
];

const apply = process.argv.includes("--apply");
class DryRun extends Error {}

try {
  await db.transaction(async (tx) => {
    for (const h of NEW_HIRES) {
      const [byJira] = await tx.select().from(people).where(eq(people.jiraAccountId, h.jiraAccountId));
      const [byName] = await tx
        .select()
        .from(people)
        .where(and(eq(people.name, h.name), eq(people.active, true)));
      const found = byJira ?? byName;
      if (found) {
        await tx
          .update(people)
          .set({ active: true, mainSkill: h.skill, jiraAccountId: h.jiraAccountId })
          .where(eq(people.id, found.id));
        console.log(`New hire ${h.name}: already here as "${found.name}", set to ${h.skill}`);
      } else {
        await tx.insert(people).values({ name: h.name, mainSkill: h.skill, jiraAccountId: h.jiraAccountId });
        console.log(`New hire ${h.name}: added as ${h.skill}`);
      }
    }

    const names = PODS.flatMap((p) => p.members);
    const found = await tx
      .select({ id: people.id, name: people.name })
      .from(people)
      .where(and(inArray(people.name, names), eq(people.active, true)));
    const idOf = new Map(found.map((p) => [p.name, p.id]));
    const missing = names.filter((n) => !idOf.has(n));
    if (missing.length) throw new Error(`No active person named: ${missing.join(", ")}. Fix the names and run again.`);

    // Everyone in the new pods leaves their old pods.
    await tx.delete(podMembers).where(inArray(podMembers.personId, [...idOf.values()]));

    const newIds: number[] = [];
    for (const p of PODS) {
      const values = {
        name: p.name,
        slug: p.slug,
        pmName: p.pm?.[0] ?? null,
        pmEmail: p.pm?.[1] ?? null,
        archived: false,
      };
      const [pod] = await tx
        .insert(pods)
        .values(values)
        .onConflictDoUpdate({ target: pods.slug, set: values })
        .returning();
      newIds.push(pod.id);
      await tx.insert(podMembers).values(p.members.map((n) => ({ podId: pod.id, personId: idOf.get(n)!, share: 100 })));
      if (p.pm) await tx.insert(allowlist).values({ email: p.pm[1] }).onConflictDoNothing();
      console.log(`${p.name}: PM ${p.pm?.[0] ?? "none"}, ${p.members.length} people`);
    }

    const old = await tx
      .select()
      .from(pods)
      .where(and(notInArray(pods.id, newIds), eq(pods.archived, false)));
    for (const o of old) {
      const left = await tx
        .select({ name: people.name })
        .from(podMembers)
        .innerJoin(people, eq(people.id, podMembers.personId))
        .where(eq(podMembers.podId, o.id));
      if (left.length)
        throw new Error(
          `${o.name} still has ${left.map((l) => l.name).join(", ")}, who are in no new pod. Add them and run again.`,
        );
      await tx.update(pods).set({ archived: true }).where(eq(pods.id, o.id));
      console.log(`Archived ${o.name}`);
    }

    if (!apply) throw new DryRun();
  });
  console.log("Applied.");
} catch (e) {
  if (!(e instanceof DryRun)) throw e;
  console.log("\nDry run: nothing changed. Run again with --apply to commit.");
} finally {
  await db.$client.end();
}
