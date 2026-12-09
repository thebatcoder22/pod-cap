import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CaretRightIcon } from "@phosphor-icons/react/dist/ssr";
import { Sheet } from "@/app/(app)/calendar/sheet";
import { listPods } from "@/server/pods";
import { requireViewer } from "@/server/session";

/** One pod's bandwidth: the Bandwidth sheet with only its people and tickets. */
export default function PodBandwidthPage(props: PageProps<"/pods/[slug]/calendar">) {
  return (
    <Suspense fallback={<div aria-hidden className="h-[36rem] animate-pulse rounded-lg bg-fill" />}>
      <PodBandwidth {...props} />
    </Suspense>
  );
}

async function PodBandwidth({ params, searchParams }: PageProps<"/pods/[slug]/calendar">) {
  const [{ slug }, query] = await Promise.all([params, searchParams, requireViewer()]);
  const pod = (await listPods()).find((p) => p.slug === slug);
  if (!pod) notFound();

  return (
    <div className="space-y-6">
      <header className="rise space-y-2">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-ink-muted">
          <Link href={`/pods/${pod.slug}`} className="hover:text-accent">
            {pod.name}
          </Link>
          <CaretRightIcon size={12} className="text-ink-faint" aria-hidden />
          <span aria-current="page">Bandwidth</span>
        </nav>
        <h1 className="text-2xl font-semibold tracking-tight">{pod.name} bandwidth</h1>
        <p className="max-w-2xl text-sm text-ink-muted">
          Who in {pod.name} is working on what, sprint by sprint, and their days booked against the days they can plan.{" "}
          <Link href="/calendar" className="text-accent hover:underline">
            See every pod&apos;s bandwidth
          </Link>
        </p>
      </header>
      <Sheet query={query} pod={pod.slug} path={`/pods/${pod.slug}/calendar`} />
    </div>
  );
}
