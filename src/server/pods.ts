import { and, asc, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { people, podMembers, pods, type Skill } from "@/db/schema";
import { isDelightreeEmail, normalizeEmail } from "./access";
import { withProficiency, type Proficiency } from "./people";
import { assertAdmin } from "./permissions";
import { podSkills } from "./planning";
import { ValidationError } from "./settings";
import type { Viewer } from "./viewer";

/** The current pods, oldest first. Archived ones are left out. */
export async function listPods(): Promise<{ slug: string; name: string; pm: string | null }[]> {
  return db
    .select({ slug: pods.slug, name: pods.name, pm: pods.pmName })
    .from(pods)
    .where(eq(pods.archived, false))
    .orderBy(asc(pods.id));
}

export type PodPage = {
  pod: {
    id: number;
    slug: string;
    name: string;
    jiraPodOptionId: string | null;
    jiraPodValue: string | null;
    pmName: string | null;
    archived: boolean;
  };
  members: {
    id: number;
    name: string;
    mainSkill: Skill;
    /** Works on the mobile app: FE by skill, Mobile by role. */
    mobile: boolean;
    jiraAccountId: string | null;
    proficiency: Proficiency;
    /** The percent of their capacity this pod plans with: under 100 when they are in another pod too. */
    share: number;
    /** Their other pod, when they are in two. */
    alsoIn: { name: string; slug: string } | null;
    /**
     * Whether their share of tickets that count in a pod they are not in counts here. Always, for someone in one pod;
     * for someone in two, only in the one with the larger share of them, then the older pod, so it counts once.
     */
    takesOutsideWork: boolean;
  }[];
  /** FE, BE, Data and AI, plus any other skill that is someone's main skill here. */
  skills: Skill[];
};

export async function getPodPage(slug: string): Promise<PodPage | null> {
  const [pod] = await db.select().from(pods).where(eq(pods.slug, slug));
  if (!pod) return null;

  const [rows, elsewhere] = await Promise.all([
    db
      .select({
        id: people.id,
        name: people.name,
        mainSkill: people.mainSkill,
        mobile: people.mobile,
        jiraAccountId: people.jiraAccountId,
        share: podMembers.share,
      })
      .from(podMembers)
      .innerJoin(people, eq(people.id, podMembers.personId))
      .where(and(eq(podMembers.podId, pod.id), eq(people.active, true)))
      .orderBy(asc(people.name)),
    db
      .select({
        personId: podMembers.personId,
        podId: pods.id,
        share: podMembers.share,
        name: pods.name,
        slug: pods.slug,
      })
      .from(podMembers)
      .innerJoin(pods, eq(pods.id, podMembers.podId))
      .where(ne(podMembers.podId, pod.id)),
  ]);
  const other = new Map(elsewhere.map(({ personId, ...p }) => [personId, p]));

  const members = (await withProficiency(rows)).map((m) => {
    const o = other.get(m.id);
    return {
      ...m,
      alsoIn: o ? { name: o.name, slug: o.slug } : null,
      takesOutsideWork: !o || m.share > o.share || (m.share === o.share && pod.id < o.podId),
    };
  });

  return {
    pod: {
      id: pod.id,
      slug: pod.slug,
      name: pod.name,
      jiraPodOptionId: pod.jiraPodOptionId,
      jiraPodValue: pod.jiraPodValue,
      pmName: pod.pmName,
      archived: pod.archived,
    },
    members,
    skills: podSkills(members),
  };
}

export type PodInput = { name: string; pmName: string; pmEmail: string };

function podFields(input: PodInput) {
  const name = input.name.trim();
  if (!name) throw new ValidationError("Enter the pod's name.");
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) throw new ValidationError("Use at least one letter or digit in the name.");
  const pmName = input.pmName.trim() || null;
  const pmEmail = input.pmEmail.trim() ? normalizeEmail(input.pmEmail) : null;
  if (pmEmail && !isDelightreeEmail(pmEmail)) throw new ValidationError("Enter the PM's @delightree.com address.");
  return { name, slug, pmName, pmEmail };
}

async function freeSlug(slug: string, podId?: number) {
  const [taken] = await db.select({ id: pods.id, name: pods.name }).from(pods).where(eq(pods.slug, slug));
  if (taken && taken.id !== podId) throw new ValidationError(`${taken.name} already has that name.`);
}

/** Adds a pod. It has no Jira POD option: its tickets are the ones its people own. */
export async function createPod(viewer: Viewer | null, input: PodInput) {
  assertAdmin(viewer);
  const fields = podFields(input);
  await freeSlug(fields.slug);
  await db.insert(pods).values(fields);
  return { name: fields.name };
}

/** Renames a pod or changes its PM. The slug follows the name, so links to the old name stop working. */
export async function updatePod(viewer: Viewer | null, podId: number, input: PodInput) {
  assertAdmin(viewer);
  const pod = await currentPod(podId);
  const fields = podFields(input);
  await freeSlug(fields.slug, pod.id);
  await db.update(pods).set(fields).where(eq(pods.id, pod.id));
  return { name: fields.name };
}

/** Archives a pod nobody is in any more: it leaves the nav and the pickers, and keeps its history. */
export async function archivePod(viewer: Viewer | null, podId: number) {
  assertAdmin(viewer);
  const pod = await currentPod(podId);
  const [member] = await db
    .select({ name: people.name })
    .from(podMembers)
    .innerJoin(people, eq(people.id, podMembers.personId))
    .where(eq(podMembers.podId, pod.id))
    .limit(1);
  if (member) throw new ValidationError(`Move ${member.name} and everyone else out of ${pod.name} first.`);
  await db.update(pods).set({ archived: true }).where(eq(pods.id, pod.id));
  return { name: pod.name };
}

async function currentPod(id: number) {
  const [pod] = Number.isInteger(id)
    ? await db
        .select()
        .from(pods)
        .where(and(eq(pods.id, id), eq(pods.archived, false)))
    : [];
  if (!pod) throw new ValidationError("Pick a pod.");
  return pod;
}
