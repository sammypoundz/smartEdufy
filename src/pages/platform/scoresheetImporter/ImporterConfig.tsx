// AI Scoresheet Importer — import configuration screen (Super Admin console).
// Step 1: pick school / session / term / class / arm / subject, then upload the
// teacher's scoresheet (PDF/JPG/JPEG/PNG, drag-and-drop or file picker) and let
// the AI extract the scores. On success the full-screen Result Compiler
// workspace opens with the extracted data.
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import platformApi from "../../../utils/platformApi";
import { fetchSchoolContext } from "./api";
import {
  ArrowUpTrayIcon,
  DocumentArrowUpIcon,
  XCircleIcon,
  SparklesIcon,
} from "@heroicons/react/24/outline";

const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png"];

export default function ImporterConfig({
  onExtracted,
}: {
  onExtracted: (jobId: string) => void;
}) {
  const [schoolId, setSchoolId] = useState("");
  const [classId, setClassId] = useState("");
  const [armId, setArmId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [yearId, setYearId] = useState("");
  const [term, setTerm] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progressLabel, setProgressLabel] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const schools = useQuery({
    queryKey: ["platform", "schools", "list"],
    queryFn: async () => (await platformApi.get("/schools?pageSize=200")).data,
  });

  const schoolOptions = useMemo(() => {
    const raw = schools.data;
    const list = (Array.isArray(raw) ? raw : (raw?.schools ?? [])) as { id: string; name: string }[];
    return list;
  }, [schools.data]);

  const context = useQuery({
    queryKey: ["scoresheet", "context", schoolId],
    enabled: !!schoolId,
    queryFn: () => fetchSchoolContext(schoolId),
  });

  const ctx = context.data;
  const arms = ctx?.arms.filter((a) => a.classId === classId) ?? [];
  const subjects = ctx?.subjectsByArm[armId] ?? [];
  const year = ctx?.academicYears.find((y) => y.id === yearId);

  const onSchool = (id: string) => {
    setSchoolId(id);
    setClassId("");
    setArmId("");
    setSubjectId("");
    setYearId("");
    setTerm("");
  };
  const onClass = (id: string) => {
    setClassId(id);
    setArmId("");
    setSubjectId("");
  };
  const onArm = (id: string) => {
    setArmId(id);
    setSubjectId("");
  };
  const onYear = (id: string) => {
    setYearId(id);
    setTerm("");
  };

  const acceptFile = (f: File | null) => {
    if (!f) return;
    if (!ALLOWED_TYPES.includes(f.type)) {
      toast.error("Only PDF, JPG, JPEG or PNG scoresheets are supported");
      return;
    }
    if (f.size > 15 * 1024 * 1024) {
      toast.error("File too large — maximum 15 MB");
      return;
    }
    setFile(f);
  };

  const ready = !!(
    schoolId &&
    classId &&
    armId &&
    subjectId &&
    yearId &&
    term &&
    file
  );

  const startImport = async () => {
    if (!ready) return;
    setUploading(true);
    setProgressLabel("Uploading scoresheet…");
    try {
      const fd = new FormData();
      fd.append("file", file!);
      fd.append("schoolId", schoolId);
      fd.append("classId", classId);
      fd.append("armId", armId);
      fd.append("subjectId", subjectId);
      fd.append("academicYearId", yearId);
      fd.append("term", term);
      setProgressLabel("AI is reading the scoresheet… this can take a moment");
      const res = await platformApi.post("/scoresheet-imports", fd, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 180_000,
      });
      toast.success("Extraction complete — opening Result Compiler");
      onExtracted(res.data.jobId);
    } catch (e: any) {
      toast.error(e?.response?.data?.error || "Import failed");
    } finally {
      setUploading(false);
      setProgressLabel("");
    }
  };

  const label =
    "text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1.5";
  const inputCls =
    "w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition";

  return (
    <div className="space-y-6">
      {/* Import configuration */}
      <div className="rounded-2xl border border-gray-200 bg-white p-5 md:p-6">
        <h2 className="font-bold text-gray-900 mb-1">Import configuration</h2>
        <p className="text-xs text-gray-500 mb-5">
          Options load from the selected school's existing records. SSS Science
          / Arts / Commercial class arms are selected exactly as configured for
          the school.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {/* School */}
          <div>
            <p className={label}>School *</p>
            <select
              className={inputCls}
              value={schoolId}
              onChange={(e) => onSchool(e.target.value)}
            >
              <option value="">Select school…</option>
              {schoolOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Session */}
          <div>
            <p className={label}>Academic session *</p>
            <select
              className={inputCls}
              value={yearId}
              disabled={!ctx}
              onChange={(e) => onYear(e.target.value)}
            >
              <option value="">
                {ctx ? "Select session…" : "Select a school first"}
              </option>
              {ctx?.academicYears.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                  {y.isActive ? " (current)" : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Term */}
          <div>
            <p className={label}>Term *</p>
            <select
              className={inputCls}
              value={term}
              disabled={!year}
              onChange={(e) => setTerm(e.target.value)}
            >
              <option value="">
                {year ? "Select term…" : "Select a session first"}
              </option>
              {year?.terms.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name}
                </option>
              ))}
              {year &&
                year.terms.length === 0 &&
                ["First Term", "Second Term", "Third Term"].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
            </select>
          </div>

          {/* Class */}
          <div>
            <p className={label}>Class *</p>
            <select
              className={inputCls}
              value={classId}
              disabled={!ctx}
              onChange={(e) => onClass(e.target.value)}
            >
              <option value="">
                {ctx ? "Select class…" : "Select a school first"}
              </option>
              {ctx?.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Arm / category */}
          <div>
            <p className={label}>Class arm / category *</p>
            <select
              className={inputCls}
              value={armId}
              disabled={!classId}
              onChange={(e) => onArm(e.target.value)}
            >
              <option value="">
                {classId ? "Select arm…" : "Select a class first"}
              </option>
              {arms.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>

          {/* Subject */}
          <div>
            <p className={label}>Subject *</p>
            <select
              className={inputCls}
              value={subjectId}
              disabled={!armId}
              onChange={(e) => setSubjectId(e.target.value)}
            >
              <option value="">
                {armId ? "Select subject…" : "Select an arm first"}
              </option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Upload */}
      <div className="rounded-2xl border border-gray-200 bg-white p-5 md:p-6">
        <h2 className="font-bold text-gray-900 mb-1">Scoresheet upload</h2>
        <p className="text-xs text-gray-500 mb-4">
          Upload the teacher's marks sheet. The original document is stored and
          stays available side-by-side while you review the extracted scores.
        </p>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            acceptFile(e.dataTransfer.files?.[0]);
          }}
          onClick={() => fileInput.current?.click()}
          className={`cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition ${
            dragOver
              ? "border-blue-500 bg-blue-50"
              : "border-gray-300 hover:border-blue-400 hover:bg-gray-50"
          }`}
        >
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            className="hidden"
            onChange={(e) => acceptFile(e.target.files?.[0] ?? null)}
          />
          <DocumentArrowUpIcon className="mx-auto h-10 w-10 text-gray-400 mb-3" />
          <p className="text-sm font-semibold text-gray-700">
            Drag &amp; drop the scoresheet here, or click to browse
          </p>
          <p className="text-xs text-gray-500 mt-1">
            PDF, JPG, JPEG or PNG · up to 15 MB
          </p>
          {file && (
            <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-blue-50 border border-blue-200 px-3 py-1.5 text-xs font-semibold text-blue-700">
              {file.name}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setFile(null);
                }}
                className="text-blue-400 hover:text-blue-600"
                aria-label="Remove file"
              >
                <XCircleIcon className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        <button
          onClick={startImport}
          disabled={!ready || uploading}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-md disabled:opacity-50 transition"
        >
          <SparklesIcon className="h-4 w-4" />
          {uploading ? "Extracting…" : "Extract scores with AI"}
        </button>
        {uploading && progressLabel && (
          <div className="mt-3 flex items-center gap-3 text-xs text-gray-500">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
            {progressLabel}
          </div>
        )}
        {!ready && !uploading && (
          <p className="mt-3 text-xs text-gray-400 flex items-center gap-1.5">
            <ArrowUpTrayIcon className="h-3.5 w-3.5" />
            Complete every field above and attach a file to enable extraction.
          </p>
        )}
      </div>
    </div>
  );
}
