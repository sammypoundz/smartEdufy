// SmartEdufy Result Compiler — full-screen AI import workspace.
// A proper application workspace (not a modal): header, summary strip,
// editable scores table built from the school's assessment components,
// student-matching controls, collapsible original-scoresheet preview,
// validation badges and the two-step save workflow (draft / save to school).
import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  recalcRowTotal,
  saveDraft,
  publishImport,
  fetchArmContext,
} from "./api";
import type { AssessmentComponent, CompilerRow, ImportJob } from "./api";

interface Props {
  job: ImportJob;
  schoolName: string;
  contextLabel: string; // session · term · class/arm · subject
  onExit: () => void;
  onChanged?: () => void;
}

type SortKey = "name" | "total";
type StatusFilter =
  | "ALL"
  | "REVIEW"
  | "UNMATCHED"
  | "INVALID"
  | "EDITED"
  | "OK";

const FLAG_LABELS: Record<string, string> = {
  OVER_MAX: "Above max mark",
  MISSING_VALUE: "Missing value",
  LOW_CONFIDENCE: "Low OCR confidence",
  UNMATCHED: "Not matched",
  NEEDS_CONFIRMATION: "Match needs confirmation",
  DUPLICATE_STUDENT: "Duplicate student row",
  EDITED: "Edited",
};

const BADGE_STYLES: Record<string, string> = {
  OVER_MAX: "bg-rose-100 text-rose-700 border-rose-200",
  MISSING_VALUE: "bg-amber-100 text-amber-700 border-amber-200",
  LOW_CONFIDENCE: "bg-orange-100 text-orange-700 border-orange-200",
  UNMATCHED: "bg-gray-100 text-gray-600 border-gray-200",
  NEEDS_CONFIRMATION: "bg-violet-100 text-violet-700 border-violet-200",
  DUPLICATE_STUDENT: "bg-rose-100 text-rose-700 border-rose-200",
  EDITED: "bg-blue-100 text-blue-700 border-blue-200",
};

export default function ResultCompilerWorkspace({
  job,
  schoolName,
  contextLabel,
  onExit,
  onChanged,
}: Props) {
  const original = useMemo(
    () => ({
      ...job,
      extraction: job.extraction
        ? JSON.parse(JSON.stringify(job.extraction))
        : null,
    }),
    [job],
  );
  const components: AssessmentComponent[] =
    original.extraction?.components ?? [];
  const [rows, setRows] = useState<CompilerRow[]>(
    (original.extraction?.rows ?? []).map((r: CompilerRow) => ({
      ...r,
      scores: { ...r.scores },
    })),
  );

  // Registered students (with admission numbers) + existing score conflicts
  const [registered, setRegistered] = useState<
    { id: string; name: string; admissionNumber: string | null }[]
  >([]);
  const existingRef = useRef<Map<string, any>>(new Map());

  // Workspace controls
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [previewOpen, setPreviewOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishSummary, setPublishSummary] = useState<null | {
    scoresSaved: number;
    recordsSkipped: number;
    conflicts: number;
  }>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [manualPick, setManualPick] = useState<string | null>(null); // rowRef of unmatched row
  const cellInputRef = useRef<HTMLInputElement | null>(null);

  // Original-extraction mutable flags before any edit
  const baseline = useRef(
    new Map(
      (original.extraction?.rows ?? []).map((r: CompilerRow) => [
        r.rowRef,
        JSON.stringify(r.scores),
      ]),
    ),
  );

  // Load registered students + existing results once
  useEffect(() => {
    fetchArmContext({
      armId: original.armId,
      subjectId: original.subjectId,
      term: original.term,
      academicYearId: original.academicYearId,
    })
      .then((data) => {
        setRegistered(data.students);
        existingRef.current = new Map(
          data.existingResults.map((e) => [e.studentId, e]),
        );
      })
      .catch(() => toast.error("Failed to load registered students"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original.armId]);

  const headerMeta = `${contextLabel} · Import ${original.importRef}`;

  // ---------- Derived: validate each row (client mirrors the server rules) --
  const validateRow = (row: CompilerRow): CompilerRow => {
    const flags: string[] = [];
    if (!row.studentId) flags.push("UNMATCHED");
    if (row.matchType === "PENDING_CONFIRM") flags.push("NEEDS_CONFIRMATION");
    if (row.confidence === "low") flags.push("LOW_CONFIDENCE");
    const dupCount = rows.filter(
      (r) => r.studentId && r.studentId === row.studentId,
    ).length;
    if (row.studentId && dupCount > 1) flags.push("DUPLICATE_STUDENT");
    for (const c of components) {
      const v = row.scores[c.key];
      if (v === null || v === undefined) flags.push("MISSING_VALUE");
      else if (v > c.maxMark || v < 0) flags.push("OVER_MAX");
    }
    if (row.edited) flags.push("EDITED");
    row.flags = flags;
    recalcRowTotal(row, components);
    return row;
  };

  const updateRow = (rowRef: string, patch: Partial<CompilerRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowRef !== rowRef) return r;
        const next = {
          ...r,
          ...patch,
          scores: patch.scores ? { ...patch.scores } : r.scores,
        };
        return validateRow(next);
      }),
    );
  };

  const setScore = (rowRef: string, key: string, raw: string) => {
    const row = rows.find((r) => r.rowRef === rowRef);
    if (!row) return;
    const comp = components.find((c) => c.key === key);
    let value: number | null = raw === "" ? null : Number(raw);
    if (value !== null && !Number.isFinite(value)) return;
    if (value !== null && comp)
      value = Math.max(0, Math.min(comp.maxMark, value));
    const edited =
      !row.edited &&
      JSON.stringify({ ...row.scores, [key]: value }) !==
        baseline.current.get(rowRef);
    updateRow(rowRef, {
      scores: { ...row.scores, [key]: value },
      edited:
        edited ||
        row.edited ||
        JSON.stringify({ ...row.scores, [key]: value }) !==
          baseline.current.get(rowRef),
      unreadable:
        value !== null
          ? row.unreadable.filter((u) => u !== key)
          : row.unreadable,
    });
  };

  // ---------- Summary ----------
  const summary = useMemo(() => {
    const registeredIds = new Set(registered.map((s) => s.id));
    const matched = rows.filter(
      (r) => r.studentId && registeredIds.has(r.studentId),
    );
    return {
      totalRegistered: registered.length,
      matched: matched.length,
      unmatched: rows.filter(
        (r) => !r.studentId || !registeredIds.has(r.studentId),
      ).length,
      review: rows.filter((r) =>
        r.flags.some((f) =>
          [
            "OVER_MAX",
            "MISSING_VALUE",
            "LOW_CONFIDENCE",
            "NEEDS_CONFIRMATION",
            "UNMATCHED",
            "DUPLICATE_STUDENT",
          ].includes(f),
        ),
      ).length,
      invalid: rows.filter((r) => r.flags.includes("OVER_MAX")).length,
      modified: rows.filter((r) => r.edited).length,
    };
  }, [rows, registered]);

  // Missing registered students (on the roster but not extracted & matched)
  const missingStudents = useMemo(() => {
    const matched = new Set(rows.map((r) => r.studentId).filter(Boolean));
    return registered.filter((s) => !matched.has(s.id));
  }, [rows, registered]);

  // ---------- Table filtering / sorting ----------
  const visibleRows = useMemo(() => {
    let list = [...rows];
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          (r.studentId &&
            registered
              .find((s) => s.id === r.studentId)
              ?.name.toLowerCase()
              .includes(q)) ||
          r.extractedName.toLowerCase().includes(q) ||
          (r.extractedAdmissionNo ?? "").toLowerCase().includes(q),
      );
    }
    if (statusFilter === "REVIEW")
      list = list.filter((r) => r.flags.some((f) => FLAG_LABELS[f]));
    if (statusFilter === "UNMATCHED")
      list = list.filter((r) => r.flags.includes("UNMATCHED"));
    if (statusFilter === "INVALID")
      list = list.filter((r) => r.flags.includes("OVER_MAX"));
    if (statusFilter === "EDITED") list = list.filter((r) => r.edited);
    if (statusFilter === "OK")
      list = list.filter((r) => !r.flags.some((f) => FLAG_LABELS[f]));
    list.sort((a, b) => {
      if (sortKey === "total") return (b.total ?? -1) - (a.total ?? -1);
      const an =
        registered.find((s) => s.id === a.studentId)?.name ?? a.extractedName;
      const bn =
        registered.find((s) => s.id === b.studentId)?.name ?? b.extractedName;
      return an.localeCompare(bn);
    });
    return list;
  }, [rows, search, statusFilter, sortKey, registered]);

  // ---------- Student assignment (manual matching) ----------
  const confirmStudent = (rowRef: string, studentId: string) => {
    updateRow(rowRef, { studentId, matchType: "EXACT_NAME" });
    setManualPick(null);
  };

  // ---------- Draft / publish ----------
  const handleSaveDraft = async () => {
    setSaving(true);
    try {
      await saveDraft(original.id, rows, "DRAFT");
      toast.success("Draft saved — you can resume editing from Import History");
      onChanged?.();
    } catch (e: any) {
      toast.error(e?.response?.data?.error || "Failed to save draft");
    } finally {
      setSaving(false);
    }
  };

  const conflicts = useMemo(() => {
    const out: { row: CompilerRow; existing: any }[] = [];
    for (const r of rows) {
      if (!r.studentId) continue;
      const ex = existingRef.current.get(r.studentId);
      if (ex && (ex.total ?? 0) !== (r.total ?? 0))
        out.push({ row: r, existing: ex });
    }
    return out;
  }, [rows]);

  const blocking = rows.filter(
    (r) =>
      r.flags.includes("OVER_MAX") ||
      r.flags.includes("NEEDS_CONFIRMATION") ||
      r.flags.includes("UNMATCHED"),
  ).length;

  const handlePublish = async () => {
    setConfirmOpen(false);
    setSaving(true);
    try {
      const result = await publishImport(original.id, true);
      setPublishSummary(result);
      onChanged?.();
    } catch (e: any) {
      toast.error(e?.response?.data?.error || "Failed to save to school");
    } finally {
      setSaving(false);
    }
  };

  // ---------- Keyboard-friendly cell editing ----------
  const onCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const cell = cellInputRef.current;
    if (!cell) return;
    const inputs = Array.from(
      document.querySelectorAll<HTMLInputElement>("input[data-score-cell]"),
    );
    const i = inputs.indexOf(cell);
    if (e.key === "Enter") {
      e.preventDefault();
      inputs[i + 1]?.focus();
      inputs[i + 1]?.select();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      inputs[i + 1]?.focus();
      inputs[i + 1]?.select();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      inputs[i - 1]?.focus();
      inputs[i - 1]?.select();
    }
  };

  const summaryCards = [
    {
      label: "Registered",
      value: summary.totalRegistered,
      tone: "text-gray-900",
    },
    { label: "Matched", value: summary.matched, tone: "text-emerald-600" },
    { label: "Unmatched", value: summary.unmatched, tone: "text-gray-500" },
    {
      label: "Needs review",
      value: summary.review,
      tone: summary.review ? "text-amber-600" : "text-gray-900",
    },
    {
      label: "Invalid",
      value: summary.invalid,
      tone: summary.invalid ? "text-rose-600" : "text-gray-900",
    },
    {
      label: "Modified",
      value: summary.modified,
      tone: summary.modified ? "text-blue-600" : "text-gray-900",
    },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-gray-50 flex flex-col">
      {/* ===== Header ===== */}
      <header className="flex-shrink-0 border-b border-gray-200 bg-white px-4 md:px-6 py-3">
        <div className="flex items-center gap-4 flex-wrap">
          <button
            onClick={onExit}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-100"
          >
            ← Close
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-extrabold text-gray-900 truncate">
                SmartEdufy Result Compiler
              </h1>
              <span className="rounded-full bg-gradient-to-r from-violet-500 to-indigo-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                AI Imported
              </span>
            </div>
            <p className="text-[11px] text-gray-500 truncate">
              {headerMeta}
            </p>
            <p className="text-[11px] text-gray-400 truncate">{schoolName} · {original.originalFileName}</p>
          </div>
          <div className="flex-1" />
          <button
            onClick={handleSaveDraft}
            disabled={saving}
            className="rounded-xl border border-gray-300 bg-white px-4 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Save as draft
          </button>
          <button
            onClick={() => {
              if (blocking > 0) {
                toast.error(
                  `${blocking} row(s) still need attention — resolve OVER_MAX / unmatched rows first`,
                );
                return;
              }
              setConfirmOpen(true);
            }}
            disabled={saving}
            className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-4 py-2 text-xs font-bold text-white shadow-md hover:shadow-lg disabled:opacity-50"
          >
            Save to school
          </button>
        </div>
      </header>

      {/* ===== Summary strip ===== */}
      <div className="flex-shrink-0 border-b border-gray-200 bg-white px-4 md:px-6 py-3 grid grid-cols-3 md:grid-cols-6 gap-3">
        {summaryCards.map((c) => (
          <div
            key={c.label}
            className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2"
          >
            <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
              {c.label}
            </p>
            <p className={`text-lg font-extrabold ${c.tone}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* ===== Main area ===== */}
      <div className="flex-1 flex min-h-0">
        {/* Scores table */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Toolbar */}
          <div className="flex-shrink-0 flex items-center gap-3 px-4 md:px-6 py-3 flex-wrap">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search students…"
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm w-56 focus:border-blue-500 focus:outline-none"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white"
            >
              <option value="ALL">All statuses</option>
              <option value="REVIEW">Needs review</option>
              <option value="UNMATCHED">Unmatched</option>
              <option value="INVALID">Invalid scores</option>
              <option value="EDITED">Modified</option>
              <option value="OK">Clean</option>
            </select>
            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white"
            >
              <option value="name">Sort by student name</option>
              <option value="total">Sort by total score</option>
            </select>
            <div className="flex-1" />
            <button
              onClick={() => setPreviewOpen((v) => !v)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50 xl:hidden"
            >
              {previewOpen ? "Hide" : "Show"} original
            </button>
          </div>

          {/* Missing-registered-students banner */}
          {missingStudents.length > 0 && (
            <div className="mx-4 md:mx-6 mb-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
              <b>{missingStudents.length} registered student(s)</b> not found on
              this scoresheet:{" "}
              {missingStudents
                .slice(0, 5)
                .map((s) => s.name)
                .join(", ")}
              {missingStudents.length > 5 ? "…" : ""}
            </div>
          )}

          {/* Table */}
          <div className="flex-1 overflow-auto px-4 md:px-6 pb-6">
            <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      Student
                    </th>
                    <th className="px-3 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      Admission No.
                    </th>
                    {components.map((c) => (
                      <th
                        key={c.key}
                        className="px-3 py-3 text-center text-[10px] font-bold uppercase tracking-wider text-gray-500 whitespace-nowrap"
                      >
                        {c.label}
                        <span className="block text-[9px] font-semibold text-gray-400 normal-case">
                          / {c.maxMark}
                        </span>
                      </th>
                    ))}
                    <th className="px-3 py-3 text-center text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      Total
                    </th>
                    <th className="px-3 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={4 + components.length}
                        className="text-center py-12 text-gray-400 text-sm"
                      >
                        No rows match the current filters.
                      </td>
                    </tr>
                  )}
                  {visibleRows.map((row) => {
                    const student = registered.find(
                      (s) => s.id === row.studentId,
                    );
                    const existing = row.studentId
                      ? existingRef.current.get(row.studentId)
                      : null;
                    const conflict =
                      existing && (existing.total ?? 0) !== (row.total ?? 0);
                    const rowProblem = row.flags.some((f) => FLAG_LABELS[f]);
                    return (
                      <tr
                        key={row.rowRef}
                        className={`border-b border-gray-100 last:border-0 ${
                          rowProblem ? "bg-amber-50/40" : ""
                        } hover:bg-gray-50`}
                      >
                        {/* Student */}
                        <td className="px-4 py-2">
                          <p className="font-semibold text-gray-900 truncate max-w-[180px]">
                            {student?.name ?? row.extractedName}
                          </p>
                          {!student && (
                            <button
                              onClick={() =>
                                setManualPick(
                                  manualPick === row.rowRef ? null : row.rowRef,
                                )
                              }
                              className="mt-0.5 text-[11px] font-bold text-blue-600 hover:underline"
                            >
                              {row.studentId
                                ? "Reassign student"
                                : "Match student manually"}
                            </button>
                          )}
                          {student && row.matchType === "PENDING_CONFIRM" && (
                            <span className="ml-1 text-[10px] font-bold text-violet-600">
                              confirm?
                            </span>
                          )}
                          {/* Manual student picker */}
                          {manualPick === row.rowRef && (
                            <div className="mt-1.5 z-10">
                              <select
                                autoFocus
                                defaultValue=""
                                onChange={(e) =>
                                  e.target.value &&
                                  confirmStudent(row.rowRef, e.target.value)
                                }
                                className="rounded-lg border border-blue-400 px-2 py-1 text-xs bg-white w-full max-w-[220px]"
                              >
                                <option value="">
                                  Select the registered student…
                                </option>
                                {registered.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}{" "}
                                    {s.admissionNumber
                                      ? `(${s.admissionNumber})`
                                      : ""}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </td>

                        {/* Admission no */}
                        <td className="px-3 py-2 text-xs text-gray-600">
                          {student?.admissionNumber ??
                            row.extractedAdmissionNo ??
                            "—"}
                        </td>

                        {/* Score cells */}
                        {components.map((c) => {
                          const unreadable = row.unreadable.includes(c.key);
                          const over = (row.scores[c.key] ?? 0) > c.maxMark;
                          return (
                            <td key={c.key} className="px-3 py-2 text-center">
                              <input
                                data-score-cell
                                ref={cellInputRef}
                                type="number"
                                min={0}
                                max={c.maxMark}
                                value={row.scores[c.key] ?? ""}
                                placeholder={unreadable ? "?" : "—"}
                                onChange={(e) =>
                                  setScore(row.rowRef, c.key, e.target.value)
                                }
                                onKeyDown={onCellKeyDown}
                                className={`w-16 rounded-lg border px-2 py-1.5 text-center text-sm font-semibold transition focus:outline-none focus:ring-2 ${
                                  over
                                    ? "border-rose-400 bg-rose-50 text-rose-700 focus:ring-rose-300"
                                    : unreadable
                                    ? "border-amber-300 bg-amber-50 focus:ring-amber-200"
                                    : "border-gray-300 focus:border-blue-500 focus:ring-blue-200"
                                }`}
                              />
                            </td>
                          );
                        })}

                        {/* Total */}
                        <td className="px-3 py-2 text-center">
                          <span className="font-extrabold text-gray-900">
                            {row.total ?? "—"}
                          </span>
                          {conflict && (
                            <span
                              className="ml-1 block text-[9px] font-bold text-rose-600"
                              title={`Existing record total: ${existing.total}`}
                            >
                              conflicts: {existing.total}
                            </span>
                          )}
                        </td>

                        {/* Status */}
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1 max-w-[170px]">
                            {row.flags.length === 0 && (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                OK · {row.confidence}
                              </span>
                            )}
                            {row.flags.map((f) => (
                              <span
                                key={f}
                                className={`rounded-full border px-2 py-0.5 text-[9px] font-bold ${
                                  BADGE_STYLES[f] ||
                                  "bg-gray-100 text-gray-600 border-gray-200"
                                }`}
                              >
                                {FLAG_LABELS[f] ?? f}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* ===== Original scoresheet preview (collapsible side panel) ===== */}
        <aside
          className={`flex-shrink-0 border-l border-gray-200 bg-white transition-all overflow-hidden ${
            previewOpen ? "w-[380px]" : "w-0"
          } hidden xl:block`}
        >
          <div className="h-full flex flex-col w-[380px]">
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
              <p className="text-xs font-bold uppercase tracking-wider text-gray-500">
                Original scoresheet
              </p>
              <button
                onClick={() => setPreviewOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-xs font-bold"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-gray-100">
              {original.originalFileType === "application/pdf" ? (
                <iframe
                  title="Original scoresheet"
                  src={original.originalFileUrl}
                  className="h-full w-full"
                />
              ) : (
                <img
                  src={original.originalFileUrl}
                  alt="Original scoresheet"
                  className="w-full"
                />
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* ===== Save-to-school confirmation dialog ===== */}
      {confirmOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="font-extrabold text-gray-900 mb-1">
              Confirm save to school
            </h3>
            <p className="text-xs text-gray-500 mb-4">
              These scores will be written into {""}
              <b>{original.term}</b> result records using the school's normal
              Result Compiler pipeline and grading rules.
            </p>
            <div className="rounded-xl border border-gray-200 bg-gray-50 divide-y divide-gray-100 text-sm mb-4">
              <div className="flex justify-between px-4 py-2">
                <span className="text-gray-500">Rows to save</span>
                <b>
                  {
                    rows.filter(
                      (r) =>
                        r.studentId && !r.flags.includes("DUPLICATE_STUDENT"),
                    ).length
                  }
                </b>
              </div>
              <div className="flex justify-between px-4 py-2">
                <span className="text-gray-500">Unmatched / skipped</span>
                <b>{summary.unmatched}</b>
              </div>
              <div className="flex justify-between px-4 py-2">
                <span className="text-gray-500">Existing score conflicts</span>
                <b className={conflicts.length ? "text-rose-600" : ""}>
                  {conflicts.length}
                </b>
              </div>
            </div>
            {conflicts.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 mb-4">
                <b>{conflicts.length} existing score conflict(es)</b> will be
                overwritten:{" "}
                {conflicts
                  .slice(0, 3)
                  .map(
                    (c) =>
                      registered.find((s) => s.id === c.row.studentId)?.name,
                  )
                  .filter(Boolean)
                  .join(", ")}
                {conflicts.length > 3 ? "…" : ""}. Confirming below explicitly
                authorises the overwrite.
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmOpen(false)}
                className="rounded-xl border border-gray-300 px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handlePublish}
                disabled={saving}
                className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {saving ? "Saving…" : "Confirm & overwrite"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Publish result dialog ===== */}
      {publishSummary && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl text-center">
            <div className="mx-auto mb-3 h-12 w-12 rounded-full bg-emerald-100 flex items-center justify-center text-2xl">
              ✅
            </div>
            <h3 className="font-extrabold text-gray-900">
              Scores saved to school
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              Import {original.importRef} · {original.term}
            </p>
            <div className="mt-4 grid grid-cols-3 gap-2 text-sm">
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 py-3">
                <p className="text-xl font-extrabold text-emerald-700">
                  {publishSummary.scoresSaved}
                </p>
                <p className="text-[10px] font-bold uppercase text-emerald-600">
                  Saved
                </p>
              </div>
              <div className="rounded-xl bg-gray-50 border border-gray-200 py-3">
                <p className="text-xl font-extrabold text-gray-700">
                  {publishSummary.recordsSkipped}
                </p>
                <p className="text-[10px] font-bold uppercase text-gray-500">
                  Skipped
                </p>
              </div>
              <div className="rounded-xl bg-amber-50 border border-amber-200 py-3">
                <p className="text-xl font-extrabold text-amber-700">
                  {publishSummary.conflicts}
                </p>
                <p className="text-[10px] font-bold uppercase text-amber-600">
                  Conflicts
                </p>
              </div>
            </div>
            <button
              onClick={() => {
                setPublishSummary(null);
                onExit();
              }}
              className="mt-5 w-full rounded-xl bg-gray-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-gray-800"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
