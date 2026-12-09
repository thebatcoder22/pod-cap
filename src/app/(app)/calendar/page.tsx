import { Suspense } from "react";
import { requireViewer } from "@/server/session";
import { Sheet } from "./sheet";

export default function BandwidthPage({ searchParams }: PageProps<"/calendar">) {
  return (
    <div className="space-y-6">
      <header className="rise space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Bandwidth</h1>
        <p className="max-w-2xl text-sm text-ink-muted">
          Who is working on what, sprint by sprint, across every pod: the epics of the tickets each person owns in Jira,
          and their days booked against the days they can plan.
        </p>
      </header>
      <Suspense fallback={<div aria-hidden className="h-[36rem] animate-pulse rounded-lg bg-fill" />}>
        <Bandwidth searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Bandwidth({ searchParams }: Pick<PageProps<"/calendar">, "searchParams">) {
  const [query] = await Promise.all([searchParams, requireViewer()]);
  return <Sheet query={query} path="/calendar" />;
}
