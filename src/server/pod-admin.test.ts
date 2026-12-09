import { beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "../../tests/db";
import { fakeJira } from "../../tests/fake-jira";
import dtpSprints from "../../tests/fixtures/dtp-board-267-sprints.json";
import type { JiraUser } from "@/db/schema";
import { addToPod, getPeopleAdmin, movePerson, removePerson, setProficiency } from "./people";
import { ForbiddenError } from "./permissions";
import { archivePod, createPod, getPodPage, listPods, updatePod } from "./pods";
import { addAllowlisted, saveJiraSettings, ValidationError } from "./settings";
import { getSprintView } from "./sprints";
import { runSync } from "./sync";
import { viewerForEmail, type Viewer } from "./viewer";

const DEV_OWNERS = "customfield_10777";
const POD = "customfield_11457";
const OCT_SPRINT_2 = dtpSprints.values.find((s) => s.id === 432)!;

let aman: Viewer;
beforeEach(async () => {
  await resetDb();
  aman = (await viewerForEmail("aman@delightree.com"))!;
  await saveJiraSettings(aman, { site: "https://delightree.atlassian.net", email: "aman@delightree.com", token: "t" });
});

const pod = async (slug: string) => (await getPodPage(slug))!.pod;
const personId = async (name: string) => (await getPeopleAdmin(aman)).members.find((m) => m.name === name)!.id;

describe("a pod Jira has no POD option for", () => {
  it("counts the tickets its people own, even under an old pod's POD option", async () => {
    await createPod(aman, { name: "Right person", pmName: "Nilesh", pmEmail: "nilesh@delightree.com" });
    const rightPerson = await pod("right-person");
    expect(rightPerson).toMatchObject({ jiraPodOptionId: null, jiraPodValue: null, pmName: "Nilesh" });

    const aman_ = await personId("Aman Tyagi");
    await movePerson(aman, aman_, (await pod("roadmap-2")).id, rightPerson.id);

    const jira = fakeJira();
    const amanAccount = jira.issues
      .flatMap((i) => [i.fields.assignee, ...((i.fields[DEV_OWNERS] ?? []) as JiraUser[])] as (JiraUser | null)[])
      .find((u) => u?.displayName === "Aman Tyagi")!;
    Object.assign(jira.issue("DTP-163").fields, {
      [POD]: { value: "RoadMap 2-Aman", id: "11232" },
      customfield_10020: [OCT_SPRINT_2],
      assignee: amanAccount,
      [DEV_OWNERS]: [],
    });
    await runSync(jira.make);

    const keys = async (podId: number) =>
      (await getSprintView(podId, String(OCT_SPRINT_2.id))).tickets.map((t) => t.key);
    expect(await keys(rightPerson.id)).toContain("DTP-163");
    expect(await keys((await pod("roadmap-2")).id)).not.toContain("DTP-163");
  });
});

describe("pod admin", () => {
  it("lets the PM edit their pod without being one of its people", async () => {
    await createPod(aman, { name: "Canopy", pmName: "Tanishq Gulati", pmEmail: "Tanishq@delightree.com" });
    await addAllowlisted(aman, "tanishq@delightree.com");
    const tanishq = (await viewerForEmail("tanishq@delightree.com"))!;
    const canopy = await pod("canopy");

    expect(tanishq).toMatchObject({ name: "Tanishq Gulati", pods: [{ slug: "canopy" }] });
    expect((await getPodPage("canopy"))!.members).toEqual([]);

    const akash = await personId("Akash Singh");
    await expect(setProficiency(tanishq, akash, "FE", 50)).rejects.toThrow(ForbiddenError);
    await movePerson(aman, akash, (await pod("roadmap-2")).id, canopy.id);
    await setProficiency(tanishq, akash, "FE", 50);
  });

  it("renames a pod, refusing a name another pod has or a non-Delightree PM", async () => {
    const atlas = await pod("atlas");
    await updatePod(aman, atlas.id, { name: "Platform", pmName: "Sonali", pmEmail: "sonali@delightree.com" });
    expect(await pod("platform")).toMatchObject({ id: atlas.id, name: "Platform", jiraPodOptionId: "11229" });

    await expect(updatePod(aman, atlas.id, { name: "Velocity", pmName: "", pmEmail: "" })).rejects.toThrow(
      "Velocity already has that name",
    );
    await expect(createPod(aman, { name: "Data trust", pmName: "", pmEmail: "a@gmail.com" })).rejects.toThrow(
      ValidationError,
    );
    await expect(createPod(aman, { name: "  ", pmName: "", pmEmail: "" })).rejects.toThrow(ValidationError);
  });

  it("archives only an empty pod, which then leaves the nav and pickers but keeps its page", async () => {
    const support = await pod("support");
    await expect(archivePod(aman, support.id)).rejects.toThrow("first");

    for (const m of (await getPodPage("support"))!.members) await removePerson(aman, m.id, support.id).catch(() => {});
    const left = (await getPodPage("support"))!.members;
    const velocity = await pod("velocity");
    for (const m of left) await movePerson(aman, m.id, support.id, velocity.id);
    await archivePod(aman, support.id);

    expect((await listPods()).map((p) => p.slug)).not.toContain("support");
    expect((await getPeopleAdmin(aman)).pods.map((p) => p.name)).not.toContain("Support");
    expect(await getPodPage("support")).toMatchObject({ pod: { archived: true } });
    await expect(addToPod(aman, await personId("Akash Singh"), support.id)).rejects.toThrow(ValidationError);
  });

  it("is admin only", async () => {
    await addAllowlisted(aman, "nilesh@delightree.com");
    const nilesh = (await viewerForEmail("nilesh@delightree.com"))!;
    await expect(createPod(nilesh, { name: "X", pmName: "", pmEmail: "" })).rejects.toThrow(ForbiddenError);
  });
});
