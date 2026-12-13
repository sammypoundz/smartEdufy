// AI Scoresheet Importer — page shell with tabs (Importer / Import History)
// and the full-screen Result Compiler workspace overlay.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import ImporterConfig from "./ImporterConfig";
import ImportHistory from "./ImportHistory";
import ResultCompilerWorkspace from "./ResultCompilerWorkspace";
import { fetchSchoolContext, fetchImportJob } from "./api";
import type { ImportJob, SchoolContext } from "./api";
import {
  SparklesIcon,
  ClipboardDocumentListIcon,
} from "@heroicons/react/24/outline";

type Tab = "importer" | "history";

export default function ScoresheetImporterPage() {
  const [tab, setTab] = useState<Tab>("importer");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);

  // Context label (session/term/class/arm/subject) resolved per active job
  const job = useQuery({
    queryKey: ["scoresheet", "workspace", activeJobId],
    enabled: !!activeJobId,
    queryFn: () => fetchImportJob(activeJobId!),
  });

  const context = useQuery({
    queryKey: ["scoresheet", "context", job.data?.schoolId],
    enabled: !!job.data?.schoolId,
    queryFn: () => fetchSchoolContext(job.data!.schoolId),
  });

  const labels = useMemo(() => {
    const j = job.data as ImportJob | undefined;
    const c = context.data as SchoolContext | undefined;
    if (!j || !c) return { schoolName: "", contextLabel: "" };
    const cls = c.classes.find((x) => x.id === j.classId)?.name ?? "";
    const arm = c.arms.find((a) => a.id === j.armId)?.label ?? "";
    const subject =
      c.subjectsByArm[j.armId]?.find((s) => s.id === j.subjectId)?.name ?? "";
    const year =
      c.academicYears.find((y) => y.id === j.academicYearId)?.name ?? "";
    return {
      schoolName: c.school.name,
      contextLabel: `${year} · ${j.term} · ${cls}${
        arm ? ` ${arm}` : ""
      } · ${subject}`,
    };
  }, [job.data, context.data]);

  if (activeJobId && job.data) {
    return (
      <ResultCompilerWorkspace
        job={job.data}
        schoolName={labels.schoolName}
        contextLabel={labels.contextLabel}
        onExit={() => {
          setActiveJobId(null);
          setHistoryKey((k) => k + 1);
          setTab("history");
        }}
        onChanged={() => setHistoryKey((k) => k + 1)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">
          AI Scoresheet Importer
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Upload a teacher's scoresheet, let the AI extract the scores, review
          them in the full-screen Result Compiler and publish straight into the
          school's existing result records.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-gray-200">
        {(
          [
            { key: "importer", label: "New import", icon: SparklesIcon },
            {
              key: "history",
              label: "Import history",
              icon: ClipboardDocumentListIcon,
            },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition ${
              tab === t.key
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-500 hover:text-gray-800"
            }`}
          >
            <t.icon className="h-4 w-4" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === "importer" ? (
        <ImporterConfig onExtracted={(id) => setActiveJobId(id)} />
      ) : (
        <ImportHistory
          key={historyKey}
          onReopen={(job) => setActiveJobId(job.id)}
        />
      )}
    </div>
  );
}
