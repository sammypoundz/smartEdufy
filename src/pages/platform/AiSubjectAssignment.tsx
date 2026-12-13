// AI Subject Registration & Assignment (Super Admin console).
// Pick a school ONLY — the AI resolves both the subjects AND the target
// classes/arms from the uploaded image or the free-text prompt. Review the
// validation plan (existing subjects -> assign, new ones -> register after
// confirmation, with the resolved class arms) and execute.
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import platformApi from "../../utils/platformApi";
import toast from "react-hot-toast";
import {
  SparklesIcon,
  DocumentArrowUpIcon,
  XCircleIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  ArrowPathIcon,
} from "@heroicons/react/24/outline";

interface PlanItem {
  subjectName: string;
  matchedSubjectId: string | null;
  willCreate: boolean;
  armIds: string[];
}

interface ResolveResponse extends Record<string, any> {
  items: PlanItem[];
  unmatchedClassLabels?: string[];
  interpretation?: string;
  classEvidence?: string[];
  model?: string;
}

interface ExecuteReport {
  assigned: number;
  alreadyAssigned: number;
  created: number;
  details: { subject: string; armLabels: string[]; status: string }[];
}

type Step = "input" | "plan" | "done";

export default function AiSubjectAssignmentPage() {
  const [schoolId, setSchoolId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [step, setStep] = useState<Step>("input");
  const [plan, setPlan] = useState<PlanItem[]>([]);
  const [aiInterpretation, setAiInterpretation] = useState("");
  const [aiEvidence, setAiEvidence] = useState<string[]>([]);
  const [unmatchedClasses, setUnmatchedClasses] = useState<string[]>([]);
  const [resolving, setResolving] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [report, setReport] = useState<ExecuteReport | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const schools = useQuery({
    queryKey: ["platform", "schools", "ai-subjects"],
    queryFn: async () => (await platformApi.get("/schools?pageSize=200")).data,
  });
  const schoolOptions = useMemo(() => {
    const raw = schools.data;
    const list = (Array.isArray(raw) ? raw : (raw?.schools ?? [])) as any[];
    return list.map((s) => ({ id: s.id, name: s.name }));
  }, [schools.data]);

  const acceptFile = (f: File | null) => {
    if (!f) return;
    const ok = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/heic",
      "image/heif",
      "application/pdf",
    ];
    if (!ok.includes(f.type)) {
      toast.error("Upload a JPG, PNG, WEBP, HEIC image or PDF");
      return;
    }
    setFile(f);
  };

  const ready = !!(schoolId && (file || prompt.trim()));

  const resolve = async () => {
    if (!ready || resolving) return;
    setResolving(true);
    try {
      const fd = new FormData();
      fd.append("schoolId", schoolId);
      if (prompt.trim()) fd.append("prompt", prompt.trim());
      if (file) fd.append("file", file);
      // NOTE: no armIds sent — the backend resolves classes/arms from the
      // prompt text or the image content against the school's class records.
      const res = await platformApi.post("/ai-subjects/resolve", fd, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 120_000,
      });
      const data = res.data as ResolveResponse;
      setPlan(data.items);
      setAiInterpretation(data.interpretation ?? "");
      setAiEvidence(data.classEvidence ?? []);
      setUnmatchedClasses(data.unmatchedClassLabels ?? []);
      setStep("plan");
    } catch (e: any) {
      toast.error(e?.response?.data?.error || "Could not resolve subjects");
    } finally {
      setResolving(false);
    }
  };

  const execute = async () => {
    if (executing) return;
    setExecuting(true);
    try {
      const res = await platformApi.post("/ai-subjects/execute", {
        schoolId,
        items: plan,
      });
      setReport(res.data);
      setStep("done");
    } catch (e: any) {
      toast.error(e?.response?.data?.error || "Assignment failed");
    } finally {
      setExecuting(false);
    }
  };

  const reset = () => {
    setStep("input");
    setPlan([]);
    setAiInterpretation("");
    setAiEvidence([]);
    setUnmatchedClasses([]);
    setReport(null);
    setFile(null);
    setPrompt("");
  };

  const label =
    "text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1.5";
  const inputCls =
    "w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">
          AI Subject Registration &amp; Assignment
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Select the school, then upload an image of the subject list or type
          what you need — the AI figures out BOTH the subjects AND the classes /
          arms to assign them to. Existing subjects are simply assigned; new
          ones are registered first.
        </p>
      </div>

      {step === "input" && (
        <div className="space-y-6">
          {/* School */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5 md:p-6">
            <h2 className="font-bold text-gray-900 mb-4">Target school</h2>
            <p className={label}>School *</p>
            <select
              className={inputCls}
              value={schoolId}
              onChange={(e) => setSchoolId(e.target.value)}
            >
              <option value="">Select school…</option>
              {schoolOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className="mt-2 text-[11px] text-gray-400">
              Classes and arms are resolved automatically from your prompt or
              the uploaded document — no need to pick them manually.
            </p>
          </div>

          {/* Input: image or prompt */}
          <div className="rounded-2xl border border-gray-200 bg-white p-5 md:p-6">
            <h2 className="font-bold text-gray-900 mb-1">Subject source</h2>
            <p className="text-xs text-gray-500 mb-4">
              Upload a photo/scan of the subject list (or curriculum/timetable),
              or simply type what you need. The document should mention the
              class(es) it applies to — e.g. "JSS 1", "SS2 Science".
            </p>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
                className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition ${
                  dragOver
                    ? "border-blue-500 bg-blue-50"
                    : "border-gray-300 hover:border-blue-400 hover:bg-gray-50"
                }`}
              >
                <input
                  ref={fileInput}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,image/jpeg,image/png,image/webp,image/heic,application/pdf"
                  className="hidden"
                  onChange={(e) => acceptFile(e.target.files?.[0] ?? null)}
                />
                <DocumentArrowUpIcon className="mx-auto h-8 w-8 text-gray-400 mb-2" />
                <p className="text-xs font-semibold text-gray-700">
                  Drag &amp; drop or click to browse
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  JPG, PNG, WEBP, HEIC or PDF
                </p>
                {file && (
                  <div className="mt-3 inline-flex items-center gap-2 rounded-full bg-blue-50 border border-blue-200 px-3 py-1.5 text-xs font-semibold text-blue-700">
                    {file.name}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setFile(null);
                      }}
                      className="text-blue-400 hover:text-blue-600"
                    >
                      <XCircleIcon className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
              <div>
                <p className={label}>Or describe it (prompt)</p>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={5}
                  placeholder='e.g. "Register Further Mathematics, Economics and Government and assign them to SSS 1 Science, Arts and Commercial arms"'
                  className={`${inputCls} resize-none`}
                />
                <p className="mt-1.5 text-[11px] text-gray-400">
                  Image and prompt can be combined — subjects and classes from
                  both are merged.
                </p>
              </div>
            </div>

            <button
              onClick={resolve}
              disabled={!ready || resolving}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-md disabled:opacity-50"
            >
              {resolving ? (
                <ArrowPathIcon className="h-4 w-4 animate-spin" />
              ) : (
                <SparklesIcon className="h-4 w-4" />
              )}
              {resolving
                ? "AI is resolving subjects & classes…"
                : "Resolve & validate subjects"}
            </button>
          </div>
        </div>
      )}

      {/* ---- Plan review ---- */}
      {step === "plan" && (
        <div className="rounded-2xl border border-gray-200 bg-white p-5 md:p-6">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div>
              <h2 className="font-bold text-gray-900">Validation plan</h2>
              <p className="text-xs text-gray-500">
                {plan.filter((p) => !p.willCreate).length} subject(s) already
                exist — they will only be assigned.{" "}
                {plan.filter((p) => p.willCreate).length} new subject(s) will be
                registered first. Target classes/arms were resolved from your
                input.
              </p>
            </div>
            <button
              onClick={reset}
              className="text-xs font-bold text-blue-600 hover:underline"
            >
              ← Start over
            </button>
          </div>

          {/* AI interpretation of the document/prompt */}
          {aiInterpretation && (
            <div className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 mb-1 flex items-center gap-1.5">
                <SparklesIcon className="h-3.5 w-3.5" /> How the AI determined the classes
              </p>
              <p className="text-xs text-indigo-900 leading-relaxed">{aiInterpretation}</p>
              {aiEvidence.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {aiEvidence.map((e, i) => (
                    <li key={i} className="text-[11px] text-indigo-700 italic">“{e}”</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Classes mentioned in the input that don't exist in this school */}
          {unmatchedClasses.length > 0 && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
              <p className="text-xs text-amber-800">
                <b>Not found in this school:</b> {unmatchedClasses.join(", ")} — these
                references were ignored. Create the classes first if they should be
                included.
              </p>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-gray-200">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  {["Subject", "Status", "Classes (arms) to assign"].map((h) => (
                    <th
                      key={h}
                      className="px-4 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {plan.map((p, i) => (
                  <tr
                    key={i}
                    className="border-b border-gray-100 last:border-0 hover:bg-gray-50"
                  >
                    <td className="px-4 py-2.5 font-semibold text-gray-900">
                      {p.subjectName}
                    </td>
                    <td className="px-4 py-2.5">
                      {p.willCreate ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                          <ExclamationTriangleIcon className="h-3 w-3" /> New —
                          will register
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                          <CheckCircleIcon className="h-3 w-3" /> Exists — will
                          assign
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-gray-600">
                      {p.armIds.length} arm(s)
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button
            onClick={execute}
            disabled={executing || plan.every((p) => p.armIds.length === 0)}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-5 py-3 text-sm font-bold text-white shadow-md disabled:opacity-50"
          >
            {executing ? (
              <ArrowPathIcon className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircleIcon className="h-4 w-4" />
            )}
            {executing ? "Assigning…" : "Confirm & assign to classes"}
          </button>
        </div>
      )}

      {/* ---- Done ---- */}
      {step === "done" && report && (
        <div className="rounded-2xl border border-gray-200 bg-white p-5 md:p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-11 w-11 rounded-full bg-emerald-100 flex items-center justify-center">
              <CheckCircleIcon className="h-6 w-6 text-emerald-600" />
            </div>
            <div>
              <h2 className="font-bold text-gray-900">Assignment complete</h2>
              <p className="text-xs text-gray-500">
                {report.assigned} assigned · {report.alreadyAssigned} already
                assigned (skipped) · {report.created} newly registered
              </p>
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border border-gray-200">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  {["Subject", "Classes (arms)", "Result"].map((h) => (
                    <th
                      key={h}
                      className="px-4 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.details.map((d, i) => (
                  <tr
                    key={i}
                    className="border-b border-gray-100 last:border-0"
                  >
                    <td className="px-4 py-2.5 font-semibold text-gray-900">
                      {d.subject}
                    </td>
                    <td className="px-4 py-2.5 text-gray-600">
                      {d.armLabels.join(", ")}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          d.status === "ALREADY_ASSIGNED"
                            ? "bg-gray-100 text-gray-600"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {d.status.replace(/_/g, " ")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            onClick={reset}
            className="mt-5 rounded-xl border border-gray-300 px-5 py-2.5 text-sm font-bold text-gray-700 hover:bg-gray-50"
          >
            New assignment
          </button>
        </div>
      )}
    </div>
  );
}
