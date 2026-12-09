import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { people, podMembers, pods } from "@/db/schema";
import { checkAccess, normalizeEmail } from "./access";

export type Viewer = {
  email: string;
  name: string;
  /** On the allowlist: may edit their own pods. Everyone else at Delightree views only. */
  canEdit: boolean;
  isAdmin: boolean;
  /** The pods they are in, by share, then the pods they are the PM of. Empty for someone in neither. */
  pods: { id: number; slug: string; name: string }[];
};

/** Re-checks the allowlist so removing an address revokes edit rights on the next request. */
export async function viewerForEmail(rawEmail: string): Promise<Viewer | null> {
  const email = normalizeEmail(rawEmail);
  const access = await checkAccess(email);
  if (!access.allowed) return null;

  const [member, pm] = await Promise.all([
    db
      .select({ name: people.name, podId: pods.id, podSlug: pods.slug, podName: pods.name })
      .from(people)
      .leftJoin(podMembers, eq(podMembers.personId, people.id))
      .leftJoin(pods, eq(pods.id, podMembers.podId))
      .where(eq(people.email, email))
      .orderBy(desc(podMembers.share), asc(pods.id)),
    db
      .select({ name: pods.pmName, podId: pods.id, podSlug: pods.slug, podName: pods.name })
      .from(pods)
      .where(and(eq(pods.pmEmail, email), eq(pods.archived, false)))
      .orderBy(asc(pods.id)),
  ]);
  const rows = [...member, ...pm];

  return {
    email,
    name: rows.find((r) => r.name)?.name ?? email,
    canEdit: access.canEdit,
    isAdmin: access.isAdmin,
    pods: rows
      .flatMap((r) => (r.podId ? [{ id: r.podId, slug: r.podSlug!, name: r.podName! }] : []))
      .filter((p, i, all) => all.findIndex((q) => q.id === p.id) === i),
  };
}
