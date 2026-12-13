// AI Scoresheet Importer — import history page (Super Admin console).
// Lists every scoresheet import job with school/session/class/subject details,
// the uploading administrator and its status. Drafts can be reopened in the
// full-screen Result Compiler workspace; completed imports can be inspected.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import platformApi from "../../../utils/platformApi";
import { KpiCard } from "../shared";
import {
  ClipboardDocumentListIcon,
  ArrowPathIcon,
} from "@heroicons/react/24/outline";
import type { ImportJob } from "./api";

interface HistoryItem {
  id: string;
  importRef: string;
  schoolName: string;
  className: string;
  term: string;
  status: string;
  originalFileName: string;
  administrator: string | null;
  createdAt: string;
  studentCount: number;
}

const STATUS_STYLES: Record<string, string> = {
  DRAFT: "bg-amber-100 text-amber-700",
  REVIEW: "bg-blue-100 text-blue-700",
  COMPLETED: "bg-emerald-100 text-emerald-700",
  FAILED: "bg-rose-100 text-rose-700",
  PROCESSING: "bg-violet-100 text-violet-700",
};

export default function ImportHistory({
  onReopen,
}: {
  onReopen: (job: ImportJob) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const history = useQuery({
    queryKey: ["scoresheet", "history"],
    queryFn: async () =>
      (await platformApi.get("/scoresheet-imports")).data as HistoryItem[],
    refetchInterval: 30_000,
  });

  const reopen = async (id: string) => {
    try {
      const job = (await platformApi.get(`/scoresheet-imports/${id}`)).data;
      onReopen(job);
    } catch (e: any) {
      toast.error(e?.response?.data?.error || "Failed to open import");
    }
  };

  const jobs = history.data ?? [];
  const drafts = jobs.filter(
    (j) => j.status === "DRAFT" || j.status === "REVIEW",
  ).length;
  const completed = jobs.filter((j) => j.status === "COMPLETED").length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiCard
          label="Total imports"
          value={jobs.length}
          icon={<ClipboardDocumentListIcon className="h-5 w-5" />}
        />
        <KpiCard label="Open drafts" value={drafts} tone="amber" />
        <KpiCard label="Completed" value={completed} tone="emerald" />
        <KpiCard
          label="Failed"
          value={jobs.filter((j) => j.status === "FAILED").length}
          tone="rose"
        />
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="font-bold text-gray-900">Import history</h2>
            <p className="text-xs text-gray-500">
              Reopen drafts to resume editing, or inspect completed imports.
            </p>
          </div>
          <button
            onClick={() => history.refetch()}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 inline-flex items-center gap-1.5"
          >
            <ArrowPathIcon
              className={`h-3.5 w-3.5 ${
                history.isFetching ? "animate-spin" : ""
              }`}
            />
            Refresh
          </button>
        </div>

        {jobs.length === 0 ? (
          <div className="p-12 text-center text-sm text-gray-400">
            No scoresheet imports yet. Start one from the AI Scoresheet Importer
            page.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  {[
                    "School",
                    "Class",
                    "Term",
                    "File",
                    "Administrator",
                    "Date",
                    "Students",
                    "Status",
                    "",
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500 whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr
                    key={j.id}
                    className="border-b border-gray-100 last:border-0 hover:bg-gray-50"
                  >
                    <td className="px-4 py-3">
                      <p className="font-semibold text-gray-900">
                        {j.schoolName}
                      </p>
                      <p className="text-[10px] text-gray-400">{j.importRef}</p>
                    </td>
                    <td className="px-4 py-3 text-gray-600">{j.className}</td>
                    <td className="px-4 py-3 text-gray-600">{j.term}</td>
                    <td
                      className="px-4 py-3 text-gray-600 max-w-[180px] truncate"
                      title={j.originalFileName}
                    >
                      {j.originalFileName}
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      {j.administrator ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">
                      {new Date(j.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-gray-700">
                      {j.studentCount}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${
                          STATUS_STYLES[j.status] || "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {j.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 whitespace-nowrap">
                        <button
                          onClick={() =>
                            setOpenId(openId === j.id ? null : j.id)
                          }
                          className="text-xs font-bold text-gray-500 hover:text-gray-700"
                        >
                          {openId === j.id ? "Hide" : "Inspect"}
                        </button>
                        {(j.status === "DRAFT" || j.status === "REVIEW") && (
                          <button
                            onClick={() => reopen(j.id)}
                            className="rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-blue-700"
                          >
                            Reopen draft
                          </button>
                        )}
                        {j.status === "COMPLETED" && (
                          <button
                            onClick={() => reopen(j.id)}
                            className="rounded-lg border border-gray-300 px-3 py-1.5 text-[11px] font-bold text-gray-600 hover:bg-gray-50"
                          >
                            View import
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {openId && (
          <div className="border-t border-gray-100 bg-gray-50 px-5 py-4">
            <ImportDetail id={openId} />
          </div>
        )}
      </div>
    </div>
  );
}

function ImportDetail({ id }: { id: string }) {
  const detail = useQuery({
    queryKey: ["scoresheet", "job", id],
    queryFn: async () =>
      (await platformApi.get(`/scoresheet-imports/${id}`)).data,
  });
  if (detail.isLoading)
    return <p className="text-xs text-gray-400">Loading…</p>;
  if (detail.isError)
    return (
      <p className="text-xs text-rose-500">Failed to load import detail.</p>
    );
  const d = detail.data;
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
      <Detail label="Import ref" value={d.importRef} />
      <Detail label="Status" value={d.status} />
      <Detail label="Scores saved" value={String(d.scoresSaved ?? "—")} />
      <Detail label="Records skipped" value={String(d.recordsSkipped ?? "—")} />
      <Detail label="Conflicts" value={String(d.conflicts ?? "—")} />
      <Detail
        label="Matched students"
        value={String(d.matchedStudents ?? "—")}
      />
      <Detail
        label="Requiring review"
        value={String(d.requiringReview ?? "—")}
      />
      <Detail
        label="Modified records"
        value={String(d.modifiedRecords ?? "—")}
      />
      <Detail label="Original file" value={d.originalFileName} />
      <div className="col-span-2 md:col-span-4">
        <a
          href={d.originalFileUrl}
          target="_blank"
          rel="noreferrer"
          className="text-blue-600 font-bold hover:underline"
        >
          Open original scoresheet ↗
        </a>
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white border border-gray-200 px-3 py-2">
      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
        {label}
      </p>
      <p className="font-semibold text-gray-800 truncate">{value}</p>
    </div>
  );
}
