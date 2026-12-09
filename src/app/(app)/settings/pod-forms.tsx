"use client";

import { useActionState } from "react";
import type { PeopleAdmin } from "@/server/people";
import { archivePodAction, createPodAction, updatePodAction } from "./actions";
import { ghostDanger, input, list, Live, plural, secondary } from "./form-ui";

// Name, PM, PM email, then the buttons, lined up across every row.
const grid = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_5.5rem_5rem] items-center gap-2 px-5";

/** The current pods: rename one, set its PM, or archive it once nobody is in it. */
export function Pods({ pods, members }: { pods: PeopleAdmin["pods"]; members: PeopleAdmin["members"] }) {
  const [saved, save, saving] = useActionState(updatePodAction, null);
  const [archived, archive, archiving] = useActionState(archivePodAction, null);
  const [added, add, adding] = useActionState(createPodAction, null);

  return (
    <>
      <Live states={[saved, archived, added]} />
      <ul className={list}>
        {pods.map((pod) => {
          const count = members.filter((m) => m.pod.id === pod.id).length;
          return (
            <li key={pod.id}>
              <form action={save} className={`${grid} py-3 text-sm`}>
                <input type="hidden" name="podId" value={pod.id} />
                <PodFields idPrefix={`pod-${pod.id}`} pod={pod} />
                <button type="submit" disabled={saving} className={`${secondary} w-full`}>
                  Save
                </button>
                <button
                  type="submit"
                  formAction={archive}
                  disabled={archiving || count > 0}
                  title={count > 0 ? "Move everyone out first" : undefined}
                  aria-label={`Archive ${pod.name}`}
                  className={ghostDanger}
                  onClick={(e) => {
                    if (!confirm(`Archive ${pod.name}? It leaves the nav. Its past sprints stay.`)) e.preventDefault();
                  }}
                >
                  Archive
                </button>
                <p className="col-span-full text-xs text-ink-faint">
                  {plural(count, "person", "people")}
                  {pod.jiraPodValue
                    ? ` · Jira POD ${pod.jiraPodValue}`
                    : " · No Jira POD option: counts its people's tickets"}
                </p>
              </form>
            </li>
          );
        })}
      </ul>
      <form action={add} className={`${grid} border-t border-line bg-fill/50 py-3`}>
        <PodFields
          idPrefix="new-pod"
          pod={{
            name: added?.ok ? "" : added?.fields?.name,
            pmName: added?.fields?.pmName,
            pmEmail: added?.fields?.pmEmail,
          }}
          key={added?.at}
        />
        <button type="submit" disabled={adding} className={`${secondary} w-full`}>
          {adding ? "Adding…" : "Add pod"}
        </button>
      </form>
    </>
  );
}

function PodFields({
  idPrefix,
  pod,
}: {
  idPrefix: string;
  pod: { name?: string | null; pmName?: string | null; pmEmail?: string | null };
}) {
  return (
    <>
      <label htmlFor={`${idPrefix}-name`} className="sr-only">
        Pod name
      </label>
      <input
        id={`${idPrefix}-name`}
        name="name"
        required
        defaultValue={pod.name ?? ""}
        placeholder="Pod name"
        className={`${input} font-medium`}
      />
      <label htmlFor={`${idPrefix}-pm`} className="sr-only">
        PM name
      </label>
      <input id={`${idPrefix}-pm`} name="pmName" defaultValue={pod.pmName ?? ""} placeholder="PM" className={input} />
      <label htmlFor={`${idPrefix}-pm-email`} className="sr-only">
        PM email
      </label>
      <input
        id={`${idPrefix}-pm-email`}
        name="pmEmail"
        type="email"
        defaultValue={pod.pmEmail ?? ""}
        placeholder="pm@delightree.com"
        className={input}
      />
    </>
  );
}
