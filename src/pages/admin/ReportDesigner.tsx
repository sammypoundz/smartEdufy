// AI Report Designer — dashboard, upload, AI generation, compare/approve and
// class assignment, all in one page with internal views (matches the app's
// single-page-module convention, e.g. Settings / OpenArm).
//
// API surface (backend/src/routes/reportTemplateRoutes.ts):
//   GET    /report-templates                 list + stats
//   GET    /report-templates/:id             full template
//   POST   /report-templates/upload          multipart (file, name, description, academicLevel)
//   POST   /report-templates/:id/generate    AI analyse + generate (2 tokens)
//   POST   /report-templates/:id/correct     AI correction pass (1 token)
//   POST   /report-templates/:id/regenerate  fresh AI attempt (2 tokens)
//   POST   /report-templates/:id/approve     accept template
//   POST   /report-templates/:id/assign      { classIds, academicSessionId, term, assignmentType }
//   GET    /report-template-assignments
//   GET    /report-templates/:id/preview     { html } bound with sample data
//   GET    /report-templates/class/:classId?academicSessionId=&term=

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { motion, AnimatePresence } from "framer-motion";
import toast from "react-hot-toast";
import {
  SparklesIcon,
  DocumentArrowUpIcon,
  CheckBadgeIcon,
  ArrowPathIcon,
  EyeIcon,
  UserGroupIcon,
  XMarkIcon,
  ArrowLeftIcon,
  TrashIcon,
  ExclamationTriangleIcon,
  DocumentTextIcon,
  ClockIcon,
  ArchiveBoxIcon,
  MinusIcon,
  PlusIcon,
  ChevronLeftIcon,
} from "@heroicons/react/24/outline";
import { api } from "../../utils/api";
import { useTheme } from "../../contexts/ThemeContext";

// ------------------------------------------------------------------ types

interface TemplateSummary {
  id: string;
  name: string;
  isDefault?: boolean;
  description?: string | null;
  status: string;
  academicLevel?: string | null;
  originalFileUrl?: string | null;
  originalFileType?: string | null;
  originalPages?: number | null;
  version: number;
  aiModel?: string | null;
  createdAt: string;
  approvedAt?: string | null;
  _count?: { assignments: number };
}

interface TemplateFull extends TemplateSummary {
  htmlTemplate?: string | null;
  cssTemplate?: string | null;
  reportCardDefaults?: string | null;
  pageConfigurations?: string | null;
  generationError?: string | null;
}

interface ReportCardDefaults {
  formTeacherName: string;
  teacherRemark: string;
  principalName: string;
  principalRemark: string;
  principalSignature: string;
  nextTermBegins: string;
}

function normalizeReportCardDefaults(value: unknown): ReportCardDefaults {
  const defaults =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  return {
    formTeacherName:
      typeof defaults.formTeacherName === "string" ? defaults.formTeacherName : "",
    teacherRemark:
      typeof defaults.teacherRemark === "string" ? defaults.teacherRemark : "",
    principalName:
      typeof defaults.principalName === "string" ? defaults.principalName : "",
    principalRemark:
      typeof defaults.principalRemark === "string" ? defaults.principalRemark : "",
    principalSignature:
      typeof defaults.principalSignature === "string"
        ? defaults.principalSignature
        : "",
    nextTermBegins:
      typeof defaults.nextTermBegins === "string" ? defaults.nextTermBegins : "",
  };
}

function colorInputValue(value: string, fallback: string): string {
  const match = value.match(/^rgba?\(([^)]+)\)$/i);
  if (!match) return /^#[\da-f]{6}$/i.test(value) ? value : fallback;
  const channels = match[1].split(",").map((channel) => channel.trim());
  if (channels.length > 3 && Number(channels[3]) === 0) return fallback;
  return `#${channels
    .slice(0, 3)
    .map((channel) => Number(channel).toString(16).padStart(2, "0"))
    .join("")}`;
}

const EMPTY_REPORT_CARD_DEFAULTS: ReportCardDefaults = {
  formTeacherName: "",
  teacherRemark: "",
  principalName: "",
  principalRemark: "",
  principalSignature: "",
  nextTermBegins: "",
};

const DEFAULT_STUDENT_AVATAR =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMjAiIGhlaWdodD0iMTIwIiB2aWV3Qm94PSIwIDAgMTIwIDEyMCI+PHJlY3Qgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIGZpbGw9IiNmM2Y0ZjYiLz48Y2lyY2xlIGN4PSI2MCIgY3k9IjQzIiByPSIyMiIgZmlsbD0iIzljYTNhZiIvPjxwYXRoIGQ9Ik0xOCAxMTJjNC0yNyAyMC00MyA0Mi00M3MzOCAxNiA0MiA0MyIgZmlsbD0iIzljYTNhZiIvPjwvc3ZnPg==";

interface TemplateAssignment {
  id: string;
  templateId: string;
  classIds: string[];
  academicSessionId: string;
  term: string | null;
  assignmentType: "ALL_TERMS" | "SPECIFIC_TERM";
  isActive: boolean;
}

interface ClassRow {
  id: string;
  name: string;
  arms?: { id: string; letter: string }[];
}
interface YearRow {
  id: string;
  name: string;
  isActive?: boolean;
  terms?: { id: string; name: string }[];
}

type EditableStyleProperty =
  | "color"
  | "backgroundColor"
  | "borderColor"
  | "fontSize"
  | "fontFamily"
  | "fontWeight"
  | "fontStyle"
  | "textAlign";

type View = "dashboard" | "upload" | "generating" | "compare" | "assign" | "assignments" | "editor";

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  DRAFT: {
    label: "Draft",
    cls: "bg-gray-100 text-gray-700 dark:bg-gray-700/50 dark:text-gray-300",
  },
  PROCESSING: {
    label: "Processing…",
    cls: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  },
  GENERATED: {
    label: "Generated",
    cls: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300",
  },
  AWAITING_APPROVAL: {
    label: "Awaiting approval",
    cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  },
  APPROVED: {
    label: "Approved",
    cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  },
  ARCHIVED: {
    label: "Archived",
    cls: "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400",
  },
  FAILED: {
    label: "Failed",
    cls: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  },
};

const PROCESSING_STAGES = [
  "Extracting pages from your document…",
  "Analyzing report card layout (Edufy AI vision)…",
  "Identifying dynamic fields — students, subjects, grades…",
  "Generating HTML/CSS template…",
  "Validating placeholders & sanitising markup…",
  "Preparing side-by-side preview…",
];

export default function ReportDesigner() {
  const { theme } = useTheme();
  const dark = theme === "dark";
  const [view, setView] = useState<View>("dashboard");
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [stats, setStats] = useState<{
    total: number;
    approved: number;
    drafts: number;
    awaitingApproval: number;
    assigned: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<TemplateFull | null>(null);
  const [schoolBranding, setSchoolBranding] = useState<{ name: string; logoUrl: string }>({ name: "", logoUrl: "" });

  // upload form
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [level, setLevel] = useState("PRIMARY");
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // generation stage ticker (real backend state — stage text only, no fake %)
  const [stage, setStage] = useState(0);

  // compare view
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [correctionText, setCorrectionText] = useState("");
  const [showCorrection, setShowCorrection] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<"original" | "preview">("preview");
  const [zoom, setZoom] = useState(1);

  // assign view
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [years, setYears] = useState<YearRow[]>([]);
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [term, setTerm] = useState("");
  const [assignmentType, setAssignmentType] = useState<
    "ALL_TERMS" | "SPECIFIC_TERM"
  >("ALL_TERMS");
  const [existingAssignments, setExistingAssignments] = useState<TemplateAssignment[]>([]);
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [assignmentsLoading, setAssignmentsLoading] = useState(false);
  // editor view state
  const [editorHtml, setEditorHtml] = useState("");
  const [editorCss, setEditorCss] = useState("");
  const [reportCardDefaults, setReportCardDefaults] = useState<ReportCardDefaults>(EMPTY_REPORT_CARD_DEFAULTS);
  const [signatureUploading, setSignatureUploading] = useState(false);
  const [editorPreview, setEditorPreview] = useState("");
  const [editorBusy, setEditorBusy] = useState(false);
  const [creatingDefault, setCreatingDefault] = useState(false);
  const [editorTab, setEditorTab] = useState<"elements" | "layouts" | "design" | "layers" | "data">("elements");
  const [editorZoom, setEditorZoom] = useState(72);
  const [editorDirty, setEditorDirty] = useState(false);
  const [editorPreviewMode, setEditorPreviewMode] = useState(false);
  const [fullscreenPreviewScale, setFullscreenPreviewScale] = useState(0.65);
  const [editorHistory, setEditorHistory] = useState<{ html: string; css: string }[]>([]);
  const [editorHistoryIndex, setEditorHistoryIndex] = useState(-1);
  const [primaryColor, setPrimaryColor] = useState("#1d4ed8");
  const [secondaryColor, setSecondaryColor] = useState("#dbeafe");
  const [headingFont, setHeadingFont] = useState("Segoe UI");
  const [bodyFont, setBodyFont] = useState("Segoe UI");
  const [pageOrientation, setPageOrientation] = useState<"portrait" | "landscape">("portrait");
  const [selectedSectionIndex, setSelectedSectionIndex] = useState<number | null>(null);
  const [selectedSectionIndices, setSelectedSectionIndices] = useState<number[]>([]);
  const [selectedSectionContent, setSelectedSectionContent] = useState("");
  const [selectedSectionName, setSelectedSectionName] = useState("");
  const [selectedElementPath, setSelectedElementPath] = useState<number[] | null>(null);
  const [selectedElementName, setSelectedElementName] = useState("");
  const [elementStyles, setElementStyles] = useState({
    color: "#111827",
    backgroundColor: "#ffffff",
    borderColor: "#d1d5db",
    fontSize: "11",
    fontFamily: "Arial",
    fontWeight: "400",
    fontStyle: "normal",
    textAlign: "left",
  });
  const editorIframeRef = useRef<HTMLIFrameElement>(null);
  const selectedSectionIndicesRef = useRef<number[]>([]);
  const sectionDragRef = useRef<{
    element: HTMLElement;
    root: HTMLElement;
    index: number;
    path: number[];
    isSection: boolean;
    pointerId: number;
    offsetX: number;
    offsetY: number;
    width: number;
    startPointerX: number;
    startPointerY: number;
    initialTranslateX: number;
    initialTranslateY: number;
    started: boolean;
  } | null>(null);

  useEffect(() => {
    selectedSectionIndicesRef.current = selectedSectionIndices;
  }, [selectedSectionIndices]);

  useEffect(() => {
    if (!editorPreviewMode) return;
    const fitPreview = () => {
      const pageWidth = pageOrientation === "portrait" ? 794 : 1123;
      const pageHeight = pageOrientation === "portrait" ? 1123 : 794;
      setFullscreenPreviewScale(
        Math.min((window.innerWidth - 40) / pageWidth, (window.innerHeight - 92) / pageHeight, 1),
      );
    };
    fitPreview();
    window.addEventListener("resize", fitPreview);
    return () => window.removeEventListener("resize", fitPreview);
  }, [editorPreviewMode, pageOrientation]);

  // ------------------------------------------------------------ data

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get("/report-templates");
      if (!res.ok) throw new Error("Failed to load templates");
      const data = await res.json();
      setTemplates(data.templates || []);
      setStats(data.stats || null);
    } catch (e: any) {
      toast.error(e.message || "Failed to load templates");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    let cancelled = false;
    api.get("/settings/general")
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load school branding");
        const data = await res.json();
        if (!cancelled) {
          setSchoolBranding({
            name: data.schoolName || "",
            logoUrl: data.logoUrl || "",
          });
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Could not load school branding for the report preview", error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // processing stage ticker while a generation is in flight
  useEffect(() => {
    if (view !== "generating") return;
    const t = setInterval(
      () => setStage((s) => (s + 1) % PROCESSING_STAGES.length),
      6000,
    );
    return () => clearInterval(t);
  }, [view]);

  const openTemplate = async (t: TemplateSummary) => {
    try {
      const res = await api.get(`/report-templates/${t.id}`);
      if (!res.ok) throw new Error("Failed to load template");
      const full: TemplateFull = await res.json();
      setActive(full);
      if (
        full.status === "AWAITING_APPROVAL" ||
        full.status === "APPROVED" ||
        full.status === "GENERATED"
      ) {
        setView("compare");
        loadPreview(full);
      } else if (full.status === "DRAFT") {
        setView("generating");
        runGenerate(full);
      } else {
        setView("compare");
        setPreviewHtml("");
      }
    } catch (e: any) {
      toast.error(e.message || "Failed to open template");
    }
  };

  const loadPreview = async (t: TemplateFull) => {
    setPreviewLoading(true);
    try {
      const res = await api.get(`/report-templates/${t.id}/preview`);
      if (!res.ok) throw new Error("Preview unavailable");
      const data = await res.json();
      setPreviewHtml(data.html || "");
    } catch (e: any) {
      toast.error(e.message || "Failed to build preview");
    } finally {
      setPreviewLoading(false);
    }
  };

  // ------------------------------------------------------------ actions

  const doUpload = async () => {
    if (!file) {
      toast.error("Choose a report card file first");
      return;
    }
    if (!name.trim()) {
      toast.error("Give the template a name");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", name.trim());
      if (description.trim()) fd.append("description", description.trim());
      fd.append("academicLevel", level);
      const res = await api.post("/report-templates/upload", fd);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "Upload failed");
      }
      const tpl: TemplateFull = await res.json();
      toast.success("Uploaded — starting Edufy AI generation…");
      setFile(null);
      setName("");
      setDescription("");
      setActive(tpl);
      setView("generating");
      runGenerate(tpl);
    } catch (e: any) {
      toast.error(e.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const runGenerate = async (t: TemplateFull) => {
    setStage(0);
    try {
      const res = await api.post(`/report-templates/${t.id}/generate`, {});
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "AI generation failed");
      }
      const updated: TemplateFull = await res.json();
      setActive(updated);
      setView("compare");
      loadPreview(updated);
      toast.success("Template generated — review and approve");
      loadTemplates();
    } catch (e: any) {
      toast.error(e.message || "AI generation failed");
      setView("dashboard");
      loadTemplates();
    }
  };

  const doCorrect = async () => {
    if (!active || correctionText.trim().length < 5) {
      toast.error("Describe the corrections to apply");
      return;
    }
    setBusy("correct");
    try {
      const res = await api.post(`/report-templates/${active.id}/correct`, {
        instructions: correctionText.trim(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "Correction failed");
      }
      const updated: TemplateFull = await res.json();
      setActive(updated);
      setShowCorrection(false);
      setCorrectionText("");
      loadPreview(updated);
      toast.success("AI applied your corrections");
    } catch (e: any) {
      toast.error(e.message || "Correction failed");
    } finally {
      setBusy(null);
    }
  };

  const doRegenerate = async () => {
    if (!active) return;
    setBusy("regen");
    try {
      const res = await api.post(`/report-templates/${active.id}/regenerate`, {});
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "Regeneration failed");
      }
      const updated: TemplateFull = await res.json();
      setActive(updated);
      loadPreview(updated);
      toast.success("Regenerated a fresh template");
    } catch (e: any) {
      toast.error(e.message || "Regeneration failed");
    } finally {
      setBusy(null);
    }
  };

  const doApprove = async () => {
    if (!active) return;
    setBusy("approve");
    try {
      const res = await api.post(`/report-templates/${active.id}/approve`, {});
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "Approval failed");
      }
      const updated: TemplateFull = await res.json();
      setActive(updated);
      toast.success("Template approved — you can now assign it to classes");
      setView("assign");
    } catch (e: any) {
      toast.error(e.message || "Approval failed");
    } finally {
      setBusy(null);
    }
  };

  const loadAssignData = useCallback(async () => {
    setAssignmentsLoading(true);
    try {
      const [clsRes, yrRes, asgRes] = await Promise.all([
        api.get("/classes"),
        api.get("/academic-years"),
        api.get("/report-template-assignments"),
      ]);
      if (!clsRes.ok || !yrRes.ok || !asgRes.ok)
        throw new Error("Could not load class assignments");
      const [classRows, yearRows, assignments] = await Promise.all([
        clsRes.json(),
        yrRes.json(),
        asgRes.json(),
      ]);
      const yrs: YearRow[] = yearRows;
      setClasses(classRows);
      setYears(yrs);
      setExistingAssignments(assignments);
      const activeYr = yrs.find((y) => y.isActive) || yrs[0];
      if (activeYr) {
        setSessionId((current) => current || activeYr.id);
        setTerm((current) => current || activeYr.terms?.[0]?.name || "");
      }
    } catch (error: unknown) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not load class assignments",
      );
    } finally {
      setAssignmentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view === "assign" || view === "assignments") void loadAssignData();
  }, [view, loadAssignData]);

  const openAssignmentEditor = async (assignment: TemplateAssignment) => {
    setBusy(`edit-assignment:${assignment.id}`);
    try {
      const res = await api.get(`/report-templates/${assignment.templateId}`);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "Could not load the assigned template");
      }
      const template: TemplateFull = await res.json();
      if (template.status !== "APPROVED")
        throw new Error("Only approved templates can be assigned");
      setActive(template);
      setEditingAssignmentId(assignment.id);
      setSelectedClasses(assignment.classIds);
      setSessionId(assignment.academicSessionId);
      setTerm(assignment.term || "");
      setAssignmentType(assignment.assignmentType);
      setView("assign");
    } catch (error: unknown) {
      toast.error(
        error instanceof Error ? error.message : "Could not open assignment",
      );
    } finally {
      setBusy(null);
    }
  };

  const doAssign = async () => {
    if (!active) return;
    if (selectedClasses.length === 0) {
      toast.error("Select at least one class");
      return;
    }
    if (!sessionId) {
      toast.error("Choose an academic session");
      return;
    }
    if (assignmentType === "SPECIFIC_TERM" && !term) {
      toast.error("Choose a term");
      return;
    }
    setBusy("assign");
    try {
      const assignmentPayload = {
        classIds: selectedClasses,
        academicSessionId: sessionId,
        term: assignmentType === "SPECIFIC_TERM" ? term : undefined,
        assignmentType,
      };
      const res = editingAssignmentId
        ? await api.put(
            `/report-template-assignments/${editingAssignmentId}`,
            assignmentPayload,
          )
        : await api.post(
            `/report-templates/${active.id}/assign`,
            assignmentPayload,
          );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          (data as any)?.error ||
            (editingAssignmentId ? "Assignment update failed" : "Assignment failed"),
        );
      }
      toast.success(
        editingAssignmentId
          ? "Class assignment updated"
          : `Template assigned to ${selectedClasses.length} class${
              selectedClasses.length > 1 ? "es" : ""
            }`,
      );
      setSelectedClasses([]);
      setEditingAssignmentId(null);
      loadTemplates();
      setView("assignments");
    } catch (e: any) {
      toast.error(e.message || "Assignment failed");
    } finally {
      setBusy(null);
    }
  };

  const doDelete = async (t: TemplateSummary) => {
    if (!window.confirm(`Delete template "${t.name}"? This cannot be undone.`))
      return;
    try {
      const res = await api.del(`/report-templates/${t.id}`);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "Delete failed");
      }
      toast.success("Template deleted");
      loadTemplates();
    } catch (e: any) {
      toast.error(e.message || "Delete failed");
    }
  };

  const doArchive = async (t: TemplateSummary) => {
    try {
      const res = await api.post(`/report-templates/${t.id}/archive`, {});
      if (!res.ok) throw new Error("Archive failed");
      toast.success("Template archived");
      loadTemplates();
    } catch (e: any) {
      toast.error(e.message || "Archive failed");
    }
  };

  const doSetDefault = async (t: TemplateSummary) => {
    setBusy(`default:${t.id}`);
    try {
      const res = await api.post(`/report-templates/${t.id}/default`, {});
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "Could not set the default template");
      }
      toast.success(`${t.name} is now the school default report card`);
      await loadTemplates();
    } catch (e: any) {
      toast.error(e.message || "Could not set the default template");
    } finally {
      setBusy(null);
    }
  };

  // ---------------------------- default template & editor ----------------------------

  /** One-click: create (or fetch) the school's DEFAULT report card template. */
  const doCreateDefault = async () => {
    setCreatingDefault(true);
    try {
      const res = await api.post("/report-templates/create-default", {});
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "Could not create the default template");
      }
      const data = await res.json();
      toast.success(
        data.created
          ? "Default template created, pre-filled with your school's details"
          : "Default template already exists. Opening it in the editor...",
      );
      await loadTemplates();
      const full = await api.get(`/report-templates/${data.template.id}`);
      if (full.ok) {
        const t: TemplateFull = await full.json();
        setActive(t);
        openEditor(t);
      }
    } catch (e: any) {
      toast.error(e.message || "Failed to create the default template");
    } finally {
      setCreatingDefault(false);
    }
  };

  /** Open the template editor with the template's current HTML/CSS. */
  const openEditor = (t: TemplateFull) => {
    setActive(t);
    const demoHtml = `
  <div class="rc">
    <div class="rc-header">
      <div class="rc-logo">
        <img src="{{school.logoUrl}}" alt="" />
        <div class="rc-logo-placeholder">SCHOOL<br>LOGO</div>
      </div>
      <div class="rc-school">
        <h1>{{school.name}}</h1>
        <p class="rc-motto"><b>Motto:</b> PERFECTION AND EXCELLENCE</p>
        <p>SABUWAR TAKUR, DUTSE, JIGAWA STATE</p>
        <h2>{{term.name}} Report</h2>
      </div>
      <div class="rc-photo"><img src="{{student.photoUrl}}" alt="Student profile" /></div>
    </div>
    <div class="rc-stats">
      <div class="rc-stats-main">
        <div><b>Name:</b> <span>{{student.name}}</span></div>
        <div><b>Admission No:</b> <span>{{student.admissionNumber}}</span></div>
        <div><b>Class:</b> <span>{{student.className}} {{student.armName}}</span></div>
        <div><b>No. in Class:</b> <span>{{results.studentCount}}</span></div>
      </div>
      <div class="rc-stats-main">
        <div><b>Term:</b> <span>{{term.name}}</span></div>
        <div><b>Session:</b> <span>{{session.year}}</span></div>
        <div><b>Highest Ave. in Class:</b> <span>18</span></div>
        <div><b>Lowest Ave. in Class:</b> <span>7</span></div>
      </div>
      <div class="rc-stats-result">
        <div><b>Final Grade:</b> <span>{{results.overallGrade}}</span></div>
        <div><b>Final Average:</b> <span>{{results.average}}</span></div>
        <div><b>Total Scores:</b> <span>{{results.totalScore}}</span></div>
        <div><b>Class Average:</b> <span>13.52</span></div>
      </div>
    </div>
    <div class="rc-attendance">
      <b>ATTENDANCE:</b>
      <span>Day(s) Present: <b>{{attendance.present}}</b></span>
      <span>Day(s) Absent: <b>{{attendance.absent}}</b></span>
    </div>
    <table class="rc-table">
      <thead><tr>
        <th>Subjects</th><th>CA 1<br>(10)</th><th>CA 2<br>(10)</th><th>CA 3<br>(10)</th><th>EXAM<br>(70)</th>
        <th>Total<br>Grade</th><th>Grade</th><th>POS</th><th>Out<br>of<br>Class</th><th>Low. in<br>Class</th><th>High. in<br>Class</th><th>Remark</th>
      </tr></thead>
      <tbody data-dynamic-rows="results.rows">
        <tr><td>{{row.subject}}</td><td>{{row.ca1}}</td><td>{{row.ca2}}</td><td>{{row.ca3}}</td><td>{{row.exam}}</td><td>{{row.total}}</td><td>{{row.grade}}</td><td>{{row.position}}</td><td>{{results.studentCount}}</td><td>7</td><td>18</td><td>{{row.remark}}</td></tr>
      </tbody>
    </table>
    <div class="rc-grade"><b>GRADE DETAILS:</b> A1 = 75-100, B2 = 70-74, B3 = 65-69, C4 = 60-64, C5 = 55-59, C6 = 50-54, D7 = 45-49, E8 = 40-44, F9 = 0-40 <b>No. of Subjects:</b> {{results.subjectCount}}</div>
    <div class="rc-traits">
      <table><thead><tr><th>Affective Traits</th><th>Rating</th></tr></thead><tbody>
        <tr><td>Punctuality</td><td>Rating not set</td></tr><tr><td>Attendance</td><td>Rating not set</td></tr><tr><td>Reliability</td><td>Rating not set</td></tr><tr><td>Neatness</td><td>Rating not set</td></tr><tr><td>Politeness</td><td>Rating not set</td></tr><tr><td>Honesty</td><td>Rating not set</td></tr>
      </tbody></table>
      <table><thead><tr><th>Psychomotor</th><th>Rating</th></tr></thead><tbody>
        <tr><td>Handwriting</td><td>Rating not set</td></tr><tr><td>Games</td><td>Rating not set</td></tr><tr><td>Sports</td><td>Rating not set</td></tr><tr><td>Drawing & Painting</td><td>Rating not set</td></tr><tr><td>Crafts</td><td>Rating not set</td></tr><tr><td>Musical Skills</td><td>Rating not set</td></tr>
      </tbody></table>
      <div class="rc-scale"><h3>SCALE</h3><p><b>A</b> - Excellent Degree of Observable Trait</p><p><b>B</b> - Good Level of Observable Trait</p><p><b>C</b> - Fair but Acceptable Level of Observable Trait</p><p><b>D</b> - Poor Level of Observable Trait</p><p><b>E</b> - No Observable Trait</p></div>
    </div>
    <div class="rc-remark"><b>Form Teacher:</b> {{remarks.teacherName}}</div>
    <div class="rc-remark"><b>Form Teacher's Remarks:</b> {{remarks.teacher}}</div>
    <div class="rc-remark"><b>Principal:</b> {{remarks.principalName}}<br><b>Principal's Remarks:</b> {{remarks.principal}}</div>
    <div class="rc-signature"><b>Principal's Signature:</b><span>{{signatures.principal}}</span></div>
    <div class="rc-resumption"><b>Next Term Begins:</b> {{term.nextTermBegins}}</div>
  </div>`;
    const demoCss = `
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; }
  .rc { position: relative; width: 794px; min-height: 1123px; margin: 0 auto; padding: 22px 26px 18px; font-family: "Segoe UI", Arial, sans-serif; color: #111827; background: #fff; font-size: 12px; }
  .rc-header { height: 118px; display: grid; grid-template-columns: 150px 1fr 90px; align-items: center; border: 1px solid #d1d5db; border-bottom: 0; }
  .rc-logo { height: 100%; display: grid; place-items: center; }
  .rc-logo img { max-width: 100px; max-height: 100px; object-fit: contain; }
  .rc-logo img[src=""] { display: none; }
  .rc-logo-placeholder { display: none; width: 82px; height: 82px; border: 3px solid #03a9df; place-items: center; text-align: center; color: #03a9df; font-size: 9px; font-weight: 800; }
  .rc-logo img[src=""] + .rc-logo-placeholder { display: grid; }
  .rc-school { text-align: center; line-height: 1.15; }.rc-school h1 { margin: 0; color: #00a8dc; font-size: 25px; }.rc-school p { margin: 3px 0; font-size: 10px; }.rc-school h2 { margin: 7px 0 0; color: #ec407a; font-size: 17px; }
  .rc-photo { width: 64px; height: 70px; justify-self: end; margin-right: 14px; border: 1px solid #d1d5db; border-radius: 4px; display: grid; place-items: center; overflow: hidden; color: #9ca3af; }
  .rc-photo img { width: 100%; height: 100%; object-fit: cover; }
  .rc-photo img[src=""] { display: none; }
  .rc-stats { display: grid; grid-template-columns: 1.35fr 1.35fr 1fr; border: 1px solid #d1d5db; min-height: 118px; }
  .rc-stats-main,.rc-stats-result { display: grid; align-content: center; gap: 6px; padding: 8px 12px; }.rc-stats-main div,.rc-stats-result div { display: flex; gap: 5px; }.rc-stats-main span,.rc-stats-result span { color: #4b5563; }
  .rc-attendance { height: 48px; display: grid; grid-template-columns: 1fr 1fr 1fr; align-items: center; border: 1px solid #d1d5db; border-top: 0; padding: 0 12px; }.rc-attendance span { justify-self: end; }
  table.rc-table { width: 100%; border-collapse: collapse; font-size: 9.5px; margin-top: 10px; }
  .rc-table th,.rc-table td { border: 1px solid #d1d5db; text-align: center; height: 25px; padding: 3px 4px; }.rc-table th { color: #111827; background: #f8fafc; }.rc-table td:first-child,.rc-table th:first-child { text-align: left; }
  .rc-grade { border: 1px solid #d1d5db; border-top: 0; min-height: 42px; display: flex; align-items: center; justify-content: space-between; padding: 5px 8px; font-size: 9.5px; }
  .rc-traits { min-height: 220px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; align-items: start; padding-top: 24px; padding-bottom: 16px; margin-bottom: 16px; }
  .rc-traits table { width: 100%; border-collapse: collapse; font-size: 8.5px; }.rc-traits th { background: #04a9df; color: #111827; }.rc-traits th,.rc-traits td { border: 1px solid #d1d5db; height: 21px; padding: 2px 5px; }.rc-traits td:last-child { text-align: center; }
  .rc-scale h3 { margin: 0 0 4px; background: #03a9df; text-align: center; font-size: 12px; height: 24px; line-height: 24px; }.rc-scale p { margin: 4px 0; font-size: 9.5px; line-height: 1.25; }
  .rc-remark,.rc-signature,.rc-resumption { border: 1px solid #d1d5db; border-bottom: 0; min-height: 47px; display: flex; align-items: center; gap: 7px; padding: 7px 12px; }.rc-remark:last-of-type { border-bottom: 1px solid #d1d5db; }
  .rc-signature { min-height: 58px; }.rc-signature span { margin-left: 170px; color: #a7a7a7; font-size: 38px; }.rc-resumption { min-height: 42px; border-top: 0; border-bottom: 1px solid #d1d5db; }`;
    let html = t.htmlTemplate?.trim() ? t.htmlTemplate : demoHtml;
    let css = t.cssTemplate?.trim() ? t.cssTemplate : demoCss;
    let defaults = { ...EMPTY_REPORT_CARD_DEFAULTS };
    try {
      defaults = normalizeReportCardDefaults(
        t.reportCardDefaults ? JSON.parse(t.reportCardDefaults) : {},
      );
    } catch (error) {
      console.error("Could not read report-card defaults", error);
      toast.error("Saved report-card defaults are invalid; reset them in the Data tab.");
    }
    setReportCardDefaults(defaults);
    setEditorHtml(html);
    setEditorCss(css);
    setEditorPreview("");
    setEditorDirty(false);
    setEditorHistory([{ html, css }]);
    setEditorHistoryIndex(0);
    setEditorTab("elements");
    setEditorPreviewMode(false);
    setSelectedSectionIndex(null);
    setSelectedSectionIndices([]);
    selectedSectionIndicesRef.current = [];
    setSelectedElementPath(null);
    setSelectedElementName("");
    try {
      const page = JSON.parse(t.pageConfigurations || "{}");
      setPageOrientation(page.orientation === "landscape" ? "landscape" : "portrait");
    } catch {
      setPageOrientation("portrait");
    }
    const key = `smartedufy-report-draft:${t.id}`;
    try {
      const draft = localStorage.getItem(key);
      if (draft) {
        const parsed = JSON.parse(draft);
        if (
          parsed.templateId === t.id &&
          parsed.templateVersion === t.version &&
          typeof parsed.html === "string" &&
          typeof parsed.css === "string"
        ) {
          html = parsed.html;
          css = parsed.css;
          if (parsed.reportCardDefaults) {
            defaults = normalizeReportCardDefaults(parsed.reportCardDefaults);
            setReportCardDefaults(defaults);
          }
          setEditorHtml(html);
          setEditorCss(css);
          setEditorDirty(true);
          toast("Restored an unsaved local draft", { icon: "↻" });
        } else {
          toast("An older local draft was not loaded; opening the saved template.", {
            icon: "↻",
          });
        }
      }
    } catch {
      // Ignore invalid or unavailable local drafts.
    }
    setEditorHistory([{ html, css }]);
    setEditorHistoryIndex(0);
    runEditorPreview(html, css);
    setView("editor");
  };

  const loadAndOpenEditor = async (template: TemplateSummary) => {
    try {
      const response = await api.get(`/report-templates/${template.id}`);
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Failed to load template for editing");
      }
      const fullTemplate: TemplateFull = await response.json();
      if (fullTemplate.id !== template.id) {
        throw new Error("The requested template did not match the loaded template");
      }
      openEditor(fullTemplate);
    } catch (error: any) {
      toast.error(error.message || "Failed to load template for editing");
    }
  };

  useEffect(() => {
    if (view !== "editor" || !active) return;
    const timer = window.setTimeout(() => {
      localStorage.setItem(
        `smartedufy-report-draft:${active.id}`,
        JSON.stringify({
          templateId: active.id,
          templateVersion: active.version,
          html: editorHtml,
          css: editorCss,
          reportCardDefaults,
        }),
      );
      setEditorDirty(false);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [editorHtml, editorCss, reportCardDefaults, active, view]);

  /** Live client-side preview of the editor content (sample data bound). */
  const runEditorPreview = useCallback((htmlOverride?: string, cssOverride?: string) => {
    const sourceHtml = htmlOverride ?? editorHtml;
    const sourceCss = cssOverride ?? editorCss;
    const sourceDocument = new DOMParser().parseFromString(sourceHtml, "text/html");
    const sourceRoot = sourceDocument.querySelector(".rc") || sourceDocument.body;
    const addElementPaths = (element: Element, path: number[]) => {
      element.setAttribute("data-editor-element-path", path.join("."));
      Array.from(element.children).forEach((child, index) =>
        addElementPaths(child, [...path, index]),
      );
    };
    Array.from(sourceRoot.children).forEach((section, index) => {
      section.setAttribute("data-editor-section-id", String(index));
      addElementPaths(section, [index]);
    });
    const interactiveHtml = sourceDocument.body.innerHTML;
    const sample: Record<string, any> = {
      school: { name: schoolBranding.name || "Your School", logoUrl: schoolBranding.logoUrl, address: "SABUWAR TAKUR, DUTSE, JIGAWA STATE", phone: "", email: "" },
      student: { name: "HASSAN HAMZA ALIU", admissionNumber: "GLS/0146", photoUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'%3E%3Crect width='120' height='120' fill='%23f3f4f6'/%3E%3Ccircle cx='60' cy='43' r='22' fill='%239ca3af'/%3E%3Cpath d='M18 112c4-27 20-43 42-43s38 16 42 43' fill='%239ca3af'/%3E%3C/svg%3E", gender: "Male", className: "JSS 2", armName: "Transformers" },
      session: { year: "2026-2027" },
      term: { name: "First Term", nextTermBegins: reportCardDefaults.nextTermBegins },
      attendance: { present: 0, absent: 0, total: 0, percentage: "0%" },
      results: {
        rows: [
          { subject: "BIOLOGY", ca: "15", ca1: "7", ca2: "8", ca3: "10", exam: "0", total: "15", grade: "F9", position: "9th", remark: "FAIL" },
        ],
        subjectCount: 1, totalScore: "15", average: "15", overallGrade: "F9", position: "9th", studentCount: "25",
      },
      remarks: {
        teacherName: reportCardDefaults.formTeacherName || "Sample Form Teacher",
        teacher: reportCardDefaults.teacherRemark,
        principalName: reportCardDefaults.principalName,
        principal: reportCardDefaults.principalRemark,
      },
      signatures: { teacher: "", principal: reportCardDefaults.principalSignature, stamp: "" },
      generated: { date: new Date().toLocaleDateString("en-GB") },
    };
    sample.student.photoUrl = DEFAULT_STUDENT_AVATAR;
    const bindSimple = (html: string, data: any) =>
      html.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m: string, k: string, offset: number) => {
        const parts = k.split(".");
        let cur: any = data;
        for (const p of parts) cur = cur?.[p];
        if (
          k === "signatures.principal" &&
          typeof cur === "string" &&
          /^https:\/\/res\.cloudinary\.com\/[^\s"'<>]+$/i.test(cur)
        ) {
          const prefix = html.slice(0, offset);
          if (prefix.lastIndexOf("<") > prefix.lastIndexOf(">")) {
            return cur.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
          }
          const safeUrl = cur.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
          return `<img src="${safeUrl}" alt="Principal signature" />`;
        }
        return cur === undefined || cur === null ? "" : String(cur);
      });
    // bind everything except row.* / results.rows
    const bound = bindSimple(interactiveHtml, { ...sample, results: { ...sample.results, rows: undefined } })
      .replace(/\{\{\s*row\.(\w+)\s*\}\}/g, (token) => token); // keep row tokens
    const tbodyRe = /<tbody[^>]*data-dynamic-rows=["']?results\.rows["']?[^>]*>([\s\S]*?)<\/tbody>/i;
    const mm = bound.match(tbodyRe);
    let finalHtml = bound;
    if (mm) {
      const trMatch = mm[1].match(/<tr[\s\S]*?<\/tr>/i);
      const proto = trMatch ? trMatch[0] : "";
      const cloned = sample.results.rows
        .map((r: any) => proto.replace(/\{\{\s*row\.(\w+)\s*\}\}/g, (_x: string, fd: string) => String(r[fd] ?? "")))
        .join("");
      finalHtml = bound.replace(tbodyRe, `<tbody>${cloned}</tbody>`);
    }
    setEditorPreview(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>${sourceCss}\nbody { margin: 0; display: flex; flex-direction: column; align-items: center; }\n.rc-assessments, .rc-traits { height: auto !important; min-height: 220px; padding-bottom: 16px; margin-bottom: 16px; overflow: visible !important; break-inside: avoid; page-break-inside: avoid; }\n.rc-remark, .rc-signature, .rc-resumption { clear: both; }\n.rc { position: relative; }\n[data-editor-element-path] { cursor: grab; pointer-events: auto !important; touch-action: none; }\n[data-editor-element-path]:active { cursor: grabbing; }\n[data-editor-element-path]:hover { outline: 2px solid #60a5fa; outline-offset: -2px; }\n</style></head><body>${finalHtml}</body></html>`);
  }, [editorHtml, editorCss, schoolBranding, reportCardDefaults]);

  useEffect(() => {
    if (view === "editor" && editorHtml) runEditorPreview(editorHtml, editorCss);
  }, [runEditorPreview, view, editorHtml, editorCss]);

  useEffect(() => {
    if (selectedSectionIndex === null) {
      setSelectedSectionContent("");
      setSelectedSectionName("");
      return;
    }
    const doc = new DOMParser().parseFromString(editorHtml, "text/html");
    const root = doc.querySelector(".rc") || doc.body;
    const section = root.children.item(selectedSectionIndex);
    if (!section) {
      setSelectedSectionIndex(null);
      setSelectedElementPath(null);
      return;
    }
    setSelectedSectionContent(section.innerHTML);
    setSelectedSectionName(
      section.getAttribute("data-editor-label") ||
      section.className?.toString().replace(/^rc-/, "").replace(/[-_]/g, " ") ||
      section.tagName.toLowerCase(),
    );
  }, [editorHtml, selectedSectionIndex]);

  const highlightSelectedSections = useCallback((doc: Document) => {
    const selectedPath = selectedElementPath?.join(".");
    doc.querySelectorAll<HTMLElement>("[data-editor-element-path]").forEach((element) => {
      const pathSelected =
        element.getAttribute("data-editor-element-path") === selectedPath;
      const sectionId = element.getAttribute("data-editor-section-id");
      const sectionSelected =
        sectionId !== null && selectedSectionIndices.includes(Number(sectionId));
      const selected = pathSelected || sectionSelected;
      element.style.outline = selected ? "2px solid #2563eb" : "";
      element.style.outlineOffset = selected ? "-2px" : "";
    });
  }, [selectedElementPath, selectedSectionIndices]);

  useEffect(() => {
    const doc = editorIframeRef.current?.contentDocument;
    if (!doc) return;
    highlightSelectedSections(doc);
  }, [highlightSelectedSections, selectedSectionIndex, editorPreview]);

  const applySelectedSection = () => {
    if (selectedSectionIndex === null) return;
    const doc = new DOMParser().parseFromString(editorHtml, "text/html");
    const root = doc.querySelector(".rc") || doc.body;
    const section = root.children.item(selectedSectionIndex);
    if (!section) return;
    section.innerHTML = selectedSectionContent;
    updateEditorHtml(doc.body.innerHTML);
    toast.success("Section updated");
  };

  const updateSelectedElementStyle = (
    property: EditableStyleProperty,
    value: string,
    displayValue = value,
  ) => {
    if (selectedSectionIndex === null) return;
    const doc = new DOMParser().parseFromString(editorHtml, "text/html");
    const root = doc.querySelector(".rc") || doc.body;
    const targets =
      selectedSectionIndices.length > 1
        ? selectedSectionIndices
            .map((index) => root.children.item(index))
            .filter((element): element is HTMLElement => element instanceof HTMLElement)
        : (() => {
            if (!selectedElementPath) return [];
            let element: Element | null = root;
            for (const index of selectedElementPath) {
              element = element?.children.item(index) ?? null;
            }
            return element instanceof HTMLElement ? [element] : [];
          })();
    if (targets.length === 0) return;
    targets.forEach((element) => {
      if (property === "backgroundColor") {
        element.style.background = value;
      } else {
        element.style[property] = value;
      }
    });
    updateEditorHtml(doc.body.innerHTML);
    setElementStyles((current) => ({ ...current, [property]: displayValue }));
  };

  const deleteSelectedSection = () => {
    if (selectedSectionIndex === null) return;
    const doc = new DOMParser().parseFromString(editorHtml, "text/html");
    const root = doc.querySelector(".rc") || doc.body;
    const indexes = [...new Set(selectedSectionIndices.length ? selectedSectionIndices : [selectedSectionIndex])].sort((a, b) => b - a);
    indexes.forEach((index) => root.children.item(index)?.remove());
    updateEditorHtml(doc.body.innerHTML);
    setSelectedSectionIndex(null);
    setSelectedSectionIndices([]);
    setSelectedElementPath(null);
    toast.success("Section deleted");
  };

  const groupSelectedSections = () => {
    if (selectedSectionIndices.length < 2) return;
    const doc = new DOMParser().parseFromString(editorHtml, "text/html");
    const root = doc.querySelector(".rc") || doc.body;
    const indexes = [...new Set(selectedSectionIndices)].sort((a, b) => a - b);
    const selected = indexes.map((index) => root.children.item(index)).filter((node): node is Element => Boolean(node));
    if (selected.length < 2) return;
    const firstSection = selected[0];
    const group = doc.createElement("div");
    group.className = "report-section-group";
    group.setAttribute("data-editor-label", `Group (${selected.length} sections)`);
    root.insertBefore(group, firstSection);
    selected.forEach((section) => group.appendChild(section));
    const groupIndex = Array.from(root.children).indexOf(group);
    updateEditorHtml(doc.body.innerHTML);
    setSelectedSectionIndex(groupIndex);
    setSelectedSectionIndices([groupIndex]);
    setSelectedElementPath([groupIndex]);
    setSelectedElementName("Group");
    toast.success(`${selected.length} sections grouped`);
  };

  const ungroupSelectedSection = () => {
    if (selectedSectionIndex === null) return;
    const doc = new DOMParser().parseFromString(editorHtml, "text/html");
    const root = doc.querySelector(".rc") || doc.body;
    const group = root.children.item(selectedSectionIndex);
    if (!group?.classList.contains("report-section-group")) return;
    const fragment = doc.createDocumentFragment();
    Array.from(group.children).forEach((child) => fragment.appendChild(child));
    root.insertBefore(fragment, group);
    group.remove();
    updateEditorHtml(doc.body.innerHTML);
    setSelectedSectionIndex(null);
    setSelectedSectionIndices([]);
    setSelectedElementPath(null);
    toast.success("Sections ungrouped");
  };

  const pushEditorSnapshot = (html: string, css: string) => {
    setEditorDirty(true);
    const next = [...editorHistory.slice(0, editorHistoryIndex + 1), { html, css }].slice(-50);
    setEditorHistory(next);
    setEditorHistoryIndex(next.length - 1);
  };

  const updateEditorHtml = (html: string) => {
    pushEditorSnapshot(html, editorCss);
    setEditorHtml(html);
    runEditorPreview(html, editorCss);
  };

  const updateEditorCss = (css: string) => {
    pushEditorSnapshot(editorHtml, css);
    setEditorCss(css);
    runEditorPreview(editorHtml, css);
  };

  const attachEditorInteractions = (doc: Document) => {
    const root = doc.querySelector<HTMLElement>(".rc") || doc.body;
    doc.addEventListener("pointerdown", (pointerEvent) => {
      const target = pointerEvent.target as HTMLElement | null;
      const element = target?.closest<HTMLElement>("[data-editor-element-path]");
      const section = target?.closest<HTMLElement>("[data-editor-section-id]");
      const index = Number(section?.dataset.editorSectionId);
      const path = element?.dataset.editorElementPath?.split(".").map(Number);
      if (
        !element ||
        !section ||
        !path?.length ||
        !path.every(Number.isInteger) ||
        pointerEvent.button !== 0 ||
        !Number.isInteger(index) ||
        root.children.item(index) !== section
      ) {
        return;
      }
      const elementBounds = element.getBoundingClientRect();
      const translate = doc.defaultView
        ?.getComputedStyle(element)
        .getPropertyValue("translate")
        .trim()
        .split(/\s+/) || [];
      sectionDragRef.current = {
        element,
        root,
        index,
        path,
        isSection: element === section,
        pointerId: pointerEvent.pointerId,
        offsetX: pointerEvent.clientX - elementBounds.left,
        offsetY: pointerEvent.clientY - elementBounds.top,
        width: elementBounds.width,
        startPointerX: pointerEvent.clientX,
        startPointerY: pointerEvent.clientY,
        initialTranslateX: Number.parseFloat(translate[0]) || 0,
        initialTranslateY: Number.parseFloat(translate[1]) || 0,
        started: false,
      };
      element.setPointerCapture(pointerEvent.pointerId);
    });
    doc.addEventListener("pointermove", (pointerEvent) => {
      const drag = sectionDragRef.current;
      if (!drag || pointerEvent.pointerId !== drag.pointerId) return;
      if (
        !drag.started &&
        Math.hypot(
          pointerEvent.clientX - drag.startPointerX,
          pointerEvent.clientY - drag.startPointerY,
        ) < 3
      ) {
        return;
      }
      drag.started = true;
      pointerEvent.preventDefault();
      if (drag.isSection) {
        const rootBounds = drag.root.getBoundingClientRect();
        const left = Math.max(
          0,
          Math.min(
            rootBounds.width - drag.width,
            pointerEvent.clientX - rootBounds.left - drag.offsetX,
          ),
        );
        const top = Math.max(
          0,
          pointerEvent.clientY - rootBounds.top - drag.offsetY,
        );
        drag.element.style.position = "absolute";
        drag.element.style.left = `${left}px`;
        drag.element.style.top = `${top}px`;
        drag.element.style.width = `${drag.width}px`;
        drag.element.style.margin = "0";
        drag.element.style.zIndex = "1";
      } else {
        const left =
          drag.initialTranslateX + pointerEvent.clientX - drag.startPointerX;
        const top =
          drag.initialTranslateY + pointerEvent.clientY - drag.startPointerY;
        drag.element.style.setProperty("translate", `${left}px ${top}px`);
      }
    });
    doc.addEventListener("pointerup", (pointerEvent) => {
      const drag = sectionDragRef.current;
      if (!drag || pointerEvent.pointerId !== drag.pointerId) return;
      sectionDragRef.current = null;
      if (!drag.started) return;
      pointerEvent.preventDefault();
      const updatedDoc = new DOMParser().parseFromString(editorHtml, "text/html");
      const updatedRoot =
        updatedDoc.querySelector<HTMLElement>(".rc") || updatedDoc.body;
      const section = updatedRoot.children.item(drag.index) as HTMLElement | null;
      if (!section) return;
      let movedElement: Element | null = updatedRoot;
      for (const pathIndex of drag.path) {
        movedElement = movedElement?.children.item(pathIndex) ?? null;
      }
      if (!(movedElement instanceof HTMLElement)) return;
      if (drag.isSection) {
        movedElement.style.position = "absolute";
        movedElement.style.left = drag.element.style.left;
        movedElement.style.top = drag.element.style.top;
        movedElement.style.width = drag.element.style.width;
        movedElement.style.margin = "0";
        movedElement.style.zIndex = "1";
        if (updatedRoot.classList.contains("rc")) {
          updatedRoot.style.position = "relative";
        }
      } else {
        movedElement.style.setProperty(
          "translate",
          drag.element.style.getPropertyValue("translate"),
        );
      }
      updateEditorHtml(updatedDoc.body.innerHTML);
      setSelectedSectionIndex(drag.index);
      setSelectedSectionIndices([drag.index]);
      selectedSectionIndicesRef.current = [drag.index];
      setSelectedElementPath(drag.path);
      setSelectedElementName(
        movedElement.getAttribute("data-editor-label") ||
          movedElement.className.toString().replace(/^rc-/, "").replace(/[-_]/g, " ") ||
          movedElement.tagName.toLowerCase(),
      );
    });
    doc.addEventListener("pointercancel", () => {
      sectionDragRef.current = null;
    });
    doc.addEventListener("click", (clickEvent) => {
      const target = clickEvent.target as HTMLElement | null;
      const element = target?.closest<HTMLElement>("[data-editor-element-path]");
      const section = target?.closest<HTMLElement>("[data-editor-section-id]");
      if (!element || !section) return;
      clickEvent.preventDefault();
      const path = element.dataset.editorElementPath?.split(".").map(Number);
      if (path?.length && path.every(Number.isInteger)) {
        setSelectedElementPath(path);
        const className = typeof element.className === "string" ? element.className : "";
        setSelectedElementName(
          element.getAttribute("data-editor-label") ||
            className
              .split(/\s+/)
              .filter(Boolean)
              .map((name) => name.replace(/^rc-/, "").replace(/[-_]/g, " "))
              .join(" ") ||
            element.tagName.toLowerCase(),
        );
        const computed = doc.defaultView?.getComputedStyle(element);
        if (computed) {
          const fontSize = Number.parseFloat(computed.fontSize);
          const weight = Number.parseInt(computed.fontWeight, 10);
          const fontFamily = computed.fontFamily.toLowerCase();
          setElementStyles({
            color: colorInputValue(computed.color, "#111827"),
            backgroundColor: colorInputValue(computed.backgroundColor, "#ffffff"),
            borderColor: colorInputValue(computed.borderColor, "#d1d5db"),
            fontSize: Number.isFinite(fontSize) ? String(Math.round(fontSize)) : "11",
            fontFamily: fontFamily.includes("georgia")
              ? "Georgia"
              : fontFamily.includes("verdana")
                ? "Verdana"
                : fontFamily.includes("arial")
                  ? "Arial"
                  : "Segoe UI",
            fontWeight:
              Number.isFinite(weight) && weight >= 650
                ? "700"
                : Number.isFinite(weight) && weight >= 550
                  ? "600"
                  : "400",
            fontStyle: computed.fontStyle === "italic" ? "italic" : "normal",
            textAlign: ["center", "right", "justify"].includes(computed.textAlign)
              ? computed.textAlign
              : "left",
          });
        }
      }
      const index = Number(section.dataset.editorSectionId);
      if (clickEvent.ctrlKey || clickEvent.metaKey || clickEvent.shiftKey) {
        const currentSelection = selectedSectionIndicesRef.current;
        const nextSelection = currentSelection.includes(index)
          ? currentSelection.filter((item) => item !== index)
          : [...currentSelection, index];
        selectedSectionIndicesRef.current = nextSelection;
        setSelectedSectionIndices(nextSelection);
        setSelectedSectionIndex(nextSelection[nextSelection.length - 1] ?? null);
      } else {
        setSelectedSectionIndex(index);
        setSelectedSectionIndices([index]);
      }
    });
    highlightSelectedSections(doc);
  };

  const undoEditor = () => {
    if (editorHistoryIndex <= 0) return;
    const nextIndex = editorHistoryIndex - 1;
    const snapshot = editorHistory[nextIndex];
    setEditorHistoryIndex(nextIndex);
    setEditorHtml(snapshot.html);
    setEditorCss(snapshot.css);
    setEditorDirty(true);
    setSelectedSectionIndex(null);
    setSelectedSectionIndices([]);
    setSelectedElementPath(null);
    runEditorPreview(snapshot.html, snapshot.css);
  };

  const redoEditor = () => {
    if (editorHistoryIndex >= editorHistory.length - 1) return;
    const nextIndex = editorHistoryIndex + 1;
    const snapshot = editorHistory[nextIndex];
    setEditorHistoryIndex(nextIndex);
    setEditorHtml(snapshot.html);
    setEditorCss(snapshot.css);
    setEditorDirty(true);
    setSelectedSectionIndex(null);
    setSelectedSectionIndices([]);
    setSelectedElementPath(null);
    runEditorPreview(snapshot.html, snapshot.css);
  };

  const applyTheme = (
    nextPrimary = primaryColor,
    nextSecondary = secondaryColor,
    nextHeading = headingFont,
    nextBody = bodyFont,
  ) => {
    setPrimaryColor(nextPrimary);
    setSecondaryColor(nextSecondary);
    setHeadingFont(nextHeading);
    setBodyFont(nextBody);
    const themeCss = `.rc { font-family: "${nextBody}", sans-serif; }\n.rc-school-name, .rc-title { font-family: "${nextHeading}", sans-serif; }\n.rc-header { border-bottom-color: ${nextPrimary}; }\n.rc-school-name, .rc-summary b { color: ${nextPrimary}; }\n.rc-table th { background: ${nextSecondary}; color: ${nextPrimary}; }\n`;
    const cleaned = editorCss.replace(
      /\n?\/\* smartedufy-theme-start \*\/[\s\S]*\/\* smartedufy-theme-end \*\//,
      "",
    );
    updateEditorCss(`${cleaned}\n/* smartedufy-theme-start */\n${themeCss}/* smartedufy-theme-end */`);
  };

  const applyLayoutPreset = (preset: "golden" | "modern" | "classic" | "compact" | "colorful") => {
    const presets: Record<string, string> = {
      golden: `.rc { width: 794px; min-height: 1123px; padding: 22px 26px 18px; }.rc-school h1 { color: #00a8dc; }.rc-traits th,.rc-scale h3 { background: #03a9df; }`,
      modern: `.rc { max-width: 760px; margin: 0 auto; }\n.rc-header { border-bottom: 2px solid ${primaryColor}; }\n.rc-table th { background: ${secondaryColor}; }`,
      classic: `.rc { max-width: 700px; margin: 0 auto; border: 1px solid #94a3b8; padding: 28px; }\n.rc-header { border-bottom: 3px double ${primaryColor}; }\n.rc-title { border-top: 1px solid #94a3b8; border-bottom: 1px solid #94a3b8; padding: 8px; }`,
      compact: `.rc-info { gap: 4px 12px; margin-bottom: 8px; }\n.rc-summary { margin: 8px 0; }\n.rc-table th, .rc-table td { padding: 4px 6px; }`,
      colorful: `.rc-title { background: ${primaryColor}; color: white; padding: 10px; border-radius: 8px; }\n.rc-summary div { background: ${secondaryColor}; border: 0; }`,
    };
    const cleaned = editorCss.replace(
      /\n?\/\* smartedufy-layout-start \*\/[\s\S]*\/\* smartedufy-layout-end \*\//,
      "",
    );
    updateEditorCss(`${cleaned}\n/* smartedufy-layout-start */\n${presets[preset]}\n/* smartedufy-layout-end */`);
  };

  const insertElement = (label: string) => {
    const elements: Record<string, string> = {
      "School header": `<div class="rc-header"><div><h1 class="rc-school-name">{{school.name}}</h1><p class="rc-school-meta">{{school.address}} · {{school.phone}} · {{school.email}}</p></div></div>`,
      "Student information": `<div class="rc-info"><div><b>Student:</b> {{student.name}}</div><div><b>Admission No:</b> {{student.admissionNumber}}</div><div><b>Class:</b> {{student.className}} {{student.armName}}</div><div><b>Gender:</b> {{student.gender}}</div></div>`,
      "Academic table": `<table class="rc-table"><thead><tr><th>Subject</th><th>CA</th><th>Exam</th><th>Total</th><th>Grade</th><th>Remark</th></tr></thead><tbody data-dynamic-rows="results.rows"><tr><td>{{row.subject}}</td><td>{{row.ca}}</td><td>{{row.exam}}</td><td>{{row.total}}</td><td>{{row.grade}}</td><td>{{row.remark}}</td></tr></tbody></table>`,
      "Performance summary": `<div class="rc-summary"><div>Subjects Offered<b>{{results.subjectCount}}</b></div><div>Total Score<b>{{results.totalScore}}</b></div><div>Average<b>{{results.average}}</b></div><div>Overall Grade<b>{{results.overallGrade}}</b></div></div>`,
      "Teacher remarks": `<div class="rc-remarks"><div><b>Teacher's Remark:</b> {{remarks.teacher}}</div><div><b>Principal's Remark:</b> {{remarks.principal}}</div></div>`,
      "Attendance": `<div class="rc-info"><div><b>Days Present:</b> {{attendance.present}}</div><div><b>Days Absent:</b> {{attendance.absent}}</div><div><b>Attendance:</b> {{attendance.percentage}}</div></div>`,
      "Divider": `<hr />`,
      "Custom text": `<p contenteditable="true">Enter custom text</p>`,
    };
    const snippet = elements[label] || elements["Custom text"];
    const doc = new DOMParser().parseFromString(editorHtml, "text/html");
    const root = doc.querySelector(".rc") || doc.body;
    const inserted = new DOMParser().parseFromString(snippet, "text/html");
    const section = inserted.body.firstElementChild;
    if (!section) {
      toast.error("Could not add this element");
      return;
    }
    section.setAttribute("data-editor-label", label);
    root.appendChild(section);
    updateEditorHtml(doc.body.innerHTML);
    const insertedIndex = Array.from(root.children).indexOf(section);
    setSelectedSectionIndex(insertedIndex);
    setSelectedSectionIndices([insertedIndex]);
    setSelectedElementPath([insertedIndex]);
    setSelectedElementName(label);
    toast.success(`${label} added to the report card`);
  };

  /** Persist editor edits (sanitised + version-bumped on the backend). */
  const doSaveEditor = async () => {
    if (!active) return;
    setEditorBusy(true);
    try {
      const res = await api.put(`/report-templates/${active.id}/editor`, {
        htmlTemplate: editorHtml,
        cssTemplate: editorCss,
        reportCardDefaults,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data as any)?.error || "Save failed");
      }
      const saved: TemplateFull = await res.json();
      setActive(saved);
      setEditorDirty(false);
      localStorage.removeItem(`smartedufy-report-draft:${active.id}`);
      toast.success("Template saved. A new version was created");
      loadTemplates();
    } catch (e: any) {
      toast.error(e.message || "Save failed");
    } finally {
      setEditorBusy(false);
    }
  };

  const updateReportCardDefault = (
    field: keyof ReportCardDefaults,
    value: string,
  ) => {
    setReportCardDefaults((current) => ({ ...current, [field]: value }));
    setEditorDirty(true);
  };

  const uploadPrincipalSignature = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Signature image must be smaller than 5MB");
      input.value = "";
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    setSignatureUploading(true);
    try {
      const response = await api.post(
        "/report-templates/signature-upload",
        formData,
      );
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Signature upload failed");
      }
      const data: { url: string } = await response.json();
      updateReportCardDefault("principalSignature", data.url);
      toast.success("Principal signature uploaded. Save the template to apply it.");
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Signature upload failed");
    } finally {
      setSignatureUploading(false);
      input.value = "";
    }
  };

  // ------------------------------------------------------------ render helpers

  const card = "rounded-2xl border shadow-sm";
  const cardCls = dark
    ? "bg-gray-900/70 border-white/10 text-gray-100"
    : "bg-white border-gray-200 text-gray-900";
  const muted = dark ? "text-gray-400" : "text-gray-500";
  const btnPrimary =
    "inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md hover:shadow-lg transition-all disabled:opacity-50";
  const btnGhost = `inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all ${
    dark
      ? "bg-gray-800 text-gray-200 hover:bg-gray-700"
      : "bg-gray-100 text-gray-700 hover:bg-gray-200"
  }`;

  // =========================== DASHBOARD ===========================
  const renderDashboard = () => (
    <div className="space-y-6">
      {/* stats */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          {
            label: "Total templates",
            value: stats?.total ?? 0,
            icon: DocumentTextIcon,
            tone: "from-blue-500 to-cyan-400",
          },
          {
            label: "Approved",
            value: stats?.approved ?? 0,
            icon: CheckBadgeIcon,
            tone: "from-emerald-500 to-green-400",
          },
          {
            label: "Awaiting approval",
            value: stats?.awaitingApproval ?? 0,
            icon: ClockIcon,
            tone: "from-amber-500 to-orange-400",
          },
          {
            label: "Drafts",
            value: stats?.drafts ?? 0,
            icon: SparklesIcon,
            tone: "from-violet-500 to-fuchsia-400",
          },
          {
            label: "Assigned",
            value: stats?.assigned ?? 0,
            icon: UserGroupIcon,
            tone: "from-indigo-500 to-blue-400",
          },
        ].map((s) => (
          <div key={s.label} className={`p-4 ${card} ${cardCls}`}>
            <span
              className={`inline-flex p-2 rounded-xl bg-gradient-to-br ${s.tone} shadow`}
            >
              <s.icon className="h-4 w-4 text-white" />
            </span>
            <p className="text-2xl font-extrabold mt-2">{s.value}</p>
            <p className={`text-xs ${muted}`}>{s.label}</p>
          </div>
        ))}
      </div>

      {/* upload CTA */}
      <button
        onClick={() => {
          setView("upload");
        }}
        className={`w-full flex items-center gap-4 p-5 ${card} ${cardCls} text-left hover:shadow-md transition-all`}
      >
        <span className="p-3 rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-md">
          <DocumentArrowUpIcon className="h-6 w-6 text-white" />
        </span>
        <span className="flex-1">
          <span className="block font-bold">Upload a report card design</span>
          <span className={`text-sm ${muted}`}>
            PDF, PNG or JPG — Edufy AI recreates it as an editable HTML/CSS
            template.
          </span>
        </span>
        <span className={`text-sm font-semibold text-blue-500`}>Start →</span>
      </button>

      {/* default template CTA */}
      <button
        onClick={doCreateDefault}
        disabled={creatingDefault}
        className={`w-full flex items-center gap-4 p-5 ${card} ${cardCls} text-left hover:shadow-md transition-all`}
      >
        <span className="p-3 rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 shadow-md">
          <DocumentTextIcon className="h-6 w-6 text-white" />
        </span>
        <span className="flex-1">
          <span className="block font-bold">Use the built-in default template</span>
          <span className={`text-sm ${muted}`}>
            One click gets you a polished, pre-filled report card with your
            school's name, logo and details. Fully editable afterwards.
          </span>
        </span>
        <span className={`text-sm font-semibold text-cyan-600 dark:text-cyan-400`}>
          {creatingDefault ? "Creating..." : "Create / Open"}
        </span>
      </button>

      <button
        onClick={() => setView("assignments")}
        className={`w-full flex items-center gap-4 p-5 ${card} ${cardCls} text-left hover:shadow-md transition-all`}
      >
        <span className="p-3 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-500 shadow-md">
          <UserGroupIcon className="h-6 w-6 text-white" />
        </span>
        <span className="flex-1">
          <span className="block font-bold">View and manage class assignments</span>
          <span className={`text-sm ${muted}`}>
            See which report template each class uses and edit its session,
            term, or class list.
          </span>
        </span>
        <span className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">
          Manage →
        </span>
      </button>

      {/* list */}
      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : templates.length === 0 ? (
        <div className={`text-center py-12 ${card} ${cardCls}`}>
          <SparklesIcon className="h-10 w-10 mx-auto text-violet-400" />
          <p className="mt-3 font-semibold">No templates yet</p>
          <p className={`text-sm mt-1 ${muted}`}>
            Upload your school's report card to get started.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {templates.map((t) => {
            const st = STATUS_STYLES[t.status] || STATUS_STYLES.DRAFT;
            return (
              <motion.div
                key={t.id}
                layout
                className={`p-4 ${card} ${cardCls} flex flex-col gap-3`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold truncate">{t.name}</p>
                    <p className={`text-xs ${muted}`}>
                      v{t.version} · {t.originalFileType?.toUpperCase()} ·{" "}
                      {t.originalPages ?? 1} page(s)
                    </p>
                  </div>
                  <span
                    className={`shrink-0 text-xs px-2 py-1 rounded-full font-semibold ${st.cls}`}
                  >
                    {st.label}
                  </span>
                </div>
                {t.isDefault && (
                  <span className="w-fit rounded-full bg-emerald-100 px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                    SmartEdufy default
                  </span>
                )}
                {t.description && (
                  <p className={`text-xs line-clamp-2 ${muted}`}>
                    {t.description}
                  </p>
                )}
                <div className="flex items-center gap-2 text-xs">
                  {t._count && t._count.assignments > 0 && (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <UserGroupIcon className="h-3.5 w-3.5" />{" "}
                      {t._count.assignments} class
                      {t._count.assignments > 1 ? "es" : ""}
                    </span>
                  )}
                  <span className={muted}>
                    {new Date(t.createdAt).toLocaleDateString()}
                  </span>
                </div>
                {t.status === "FAILED" && (
                  <p className="text-xs text-rose-500 flex items-center gap-1">
                    <ExclamationTriangleIcon className="h-3.5 w-3.5" />{" "}
                    Generation failed — open to retry
                  </p>
                )}
                <div className="flex flex-wrap gap-2 mt-auto pt-2 border-t border-gray-100 dark:border-gray-800">
                  <button
                    onClick={() => openTemplate(t)}
                    className={`${btnGhost} !py-1.5 !px-3`}
                  >
                    <EyeIcon className="h-4 w-4" />{" "}
                    {t.status === "DRAFT" || t.status === "FAILED"
                      ? "Generate"
                      : "View"}
                  </button>
                  <button
                    onClick={() => loadAndOpenEditor(t)}
                    className={`${btnGhost} !py-1.5 !px-3`}
                  >
                    Edit
                  </button>
                  {t.status === "APPROVED" && !t.isDefault && (
                    <button
                      onClick={() => doSetDefault(t)}
                      disabled={busy === `default:${t.id}`}
                      className={`${btnGhost} !py-1.5 !px-3`}
                    >
                      {busy === `default:${t.id}` ? "Setting…" : "Set as default"}
                    </button>
                  )}
                  {t.status === "APPROVED" && (
                    <button
                      onClick={async () => {
                        setActive(
                          await (async () => {
                            const r = await api.get(
                              `/report-templates/${t.id}`,
                            );
                            return r.ok ? await r.json() : t;
                          })(),
                        );
                        setView("assign");
                      }}
                      className={`${btnGhost} !py-1.5 !px-3`}
                    >
                      <UserGroupIcon className="h-4 w-4" /> Assign
                    </button>
                  )}
                  {t.status !== "ARCHIVED" && t.status !== "APPROVED" && (
                    <button
                      onClick={() => doArchive(t)}
                      className={`${btnGhost} !py-1.5 !px-3`}
                    >
                      <ArchiveBoxIcon className="h-4 w-4" /> Archive
                    </button>
                  )}
                  <button
                    onClick={() => doDelete(t)}
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-sm text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-900/30`}
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );

  // =========================== UPLOAD ===========================
  const renderUpload = () => (
    <div className={`max-w-2xl mx-auto p-6 ${card} ${cardCls}`}>
      <h2 className="text-xl font-bold flex items-center gap-2">
        <DocumentArrowUpIcon className="h-6 w-6 text-violet-500" /> Upload
        report card design
      </h2>
      <p className={`text-sm mt-1 ${muted}`}>
        Edufy AI will recreate this design as an HTML/CSS template bound to your
        school's real result data.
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
          const f = e.dataTransfer.files?.[0];
          if (f) setFile(f);
        }}
        onClick={() => fileInputRef.current?.click()}
        className={`mt-5 border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-colors ${
          dragOver
            ? "border-blue-500 bg-blue-50/50 dark:bg-blue-900/20"
            : dark
            ? "border-gray-600 hover:border-gray-500"
            : "border-gray-300 hover:border-gray-400"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          accept=".pdf,.png,.jpg,.jpeg"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setFile(f);
            e.target.value = "";
          }}
        />
        {file ? (
          <div>
            <p className="font-semibold">{file.name}</p>
            <p className={`text-xs mt-1 ${muted}`}>
              {(file.size / 1024 / 1024).toFixed(1)} MB — click to change
            </p>
          </div>
        ) : (
          <div>
            <DocumentArrowUpIcon className="h-10 w-10 mx-auto text-gray-400" />
            <p className="mt-2 font-medium">Drag & drop or click to browse</p>
            <p className={`text-xs mt-1 ${muted}`}>
              PDF (multi-page supported), PNG or JPG · max 15MB
            </p>
          </div>
        )}
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <label className={`block text-sm font-medium mb-1.5`}>
            Template name *
          </label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Junior Secondary Report Card"
            className={`w-full rounded-xl border-0 px-4 py-3 ring-1 ring-gray-200 dark:ring-gray-700 focus:ring-2 focus:ring-blue-500 ${
              dark ? "bg-gray-800 text-white" : "bg-white text-gray-900"
            }`}
          />
        </div>
        <div>
          <label className={`block text-sm font-medium mb-1.5`}>
            Description (optional)
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={`w-full rounded-xl border-0 px-4 py-3 ring-1 ring-gray-200 dark:ring-gray-700 focus:ring-2 focus:ring-blue-500 ${
              dark ? "bg-gray-800 text-white" : "bg-white text-gray-900"
            }`}
          />
        </div>
        <div>
          <label className={`block text-sm font-medium mb-1.5`}>
            Academic level
          </label>
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            className={`w-full rounded-xl border-0 px-4 py-3 ring-1 ring-gray-200 dark:ring-gray-700 focus:ring-2 focus:ring-blue-500 ${
              dark ? "bg-gray-800 text-white" : "bg-white text-gray-900"
            }`}
          >
            <option value="NURSERY">Nursery</option>
            <option value="PRIMARY">Primary</option>
            <option value="JUNIOR_SECONDARY">Junior Secondary</option>
            <option value="SENIOR_SECONDARY">Senior Secondary</option>
            <option value="OTHER">Other</option>
          </select>
        </div>
      </div>

      <div className="mt-6 flex gap-3 justify-end">
        <button onClick={() => setView("dashboard")} className={btnGhost}>
          Cancel
        </button>
        <button
          onClick={doUpload}
          disabled={uploading || !file || !name.trim()}
          className={btnPrimary}
        >
          {uploading ? (
            "Uploading…"
          ) : (
            <>
              <SparklesIcon className="h-4 w-4" /> Upload & Generate with Edufy
              AI
            </>
          )}
        </button>
      </div>
      <p className={`text-xs mt-3 text-right ${muted}`}>
        Generation uses 2 Edufy AI tokens.
      </p>
    </div>
  );

  // =========================== GENERATING ===========================
  const renderGenerating = () => (
    <div className={`max-w-lg mx-auto p-10 text-center ${card} ${cardCls}`}>
      <div className="relative inline-flex">
        <span className="absolute inset-0 rounded-full bg-violet-500/20 animate-ping" />
        <span className="relative p-4 rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-lg">
          <SparklesIcon className="h-8 w-8 text-white" />
        </span>
      </div>
      <h2 className="text-xl font-bold mt-5">
        Edufy AI is recreating your report card
      </h2>
      <p className={`text-sm mt-2 ${muted}`}>
        This usually takes 30–90 seconds. Keep this page open.
      </p>
      <div className="mt-6 space-y-2 text-left">
        {PROCESSING_STAGES.map((s, i) => (
          <div
            key={s}
            className={`flex items-center gap-3 text-sm px-3 py-2 rounded-xl ${
              i === stage
                ? dark
                  ? "bg-violet-900/30 text-violet-200"
                  : "bg-violet-50 text-violet-700"
                : muted
            }`}
          >
            {i < stage ? (
              <CheckBadgeIcon className="h-4 w-4 text-emerald-500" />
            ) : i === stage ? (
              <ArrowPathIcon className="h-4 w-4 animate-spin" />
            ) : (
              <span className="h-4 w-4 rounded-full border border-current opacity-40" />
            )}
            {s}
          </div>
        ))}
      </div>
    </div>
  );

  // =========================== EDITOR ===========================
  const renderEditor = () => {
    const elementItems = [
      "School header", "Student information", "Academic session", "Term",
      "Academic table", "Performance summary", "Attendance", "Teacher remarks",
      "Custom text", "Divider",
    ];
    const tabs: { id: "elements" | "layouts" | "design" | "layers" | "data"; label: string }[] = [
      { id: "elements", label: "Elements" },
      { id: "layouts", label: "Layouts" },
      { id: "design", label: "Design" },
      { id: "layers", label: "Layers" },
      { id: "data", label: "Data" },
    ];

    return (
      <div className="-mx-4 sm:-mx-6 lg:-mx-8 h-screen min-h-[620px] overflow-hidden">
        <div className="h-16 px-4 flex items-center gap-3 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950">
          <button onClick={() => setView("dashboard")} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Back to templates">
            <ChevronLeftIcon className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <input
              value={active?.name || ""}
              onChange={(e) => setActive((current) => current ? { ...current, name: e.target.value } : current)}
              onBlur={async () => {
                if (!active) return;
                await api.put(`/report-templates/${active.id}`, { name: active.name });
              }}
              className="w-full max-w-xs bg-transparent font-semibold outline-none"
              aria-label="Template name"
            />
            <p className={`text-[11px] ${editorDirty ? "text-amber-500" : "text-emerald-500"}`}>
              {editorBusy ? "Saving..." : editorDirty ? "Unsaved local changes" : "Saved locally"}
            </p>
          </div>
          <div className="hidden md:flex items-center gap-1 rounded-lg border border-gray-200 dark:border-gray-800 p-1">
            <button onClick={undoEditor} disabled={editorHistoryIndex <= 0} className="px-2 py-1.5 text-xs disabled:opacity-30">Undo</button>
            <button onClick={redoEditor} disabled={editorHistoryIndex >= editorHistory.length - 1} className="px-2 py-1.5 text-xs disabled:opacity-30">Redo</button>
          </div>
          <button onClick={() => {
            runEditorPreview();
            setEditorPreviewMode(true);
          }} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-gray-100 dark:hover:bg-gray-800">
            <EyeIcon className="h-4 w-4" /><span className="hidden sm:inline">Preview</span>
          </button>
          <button onClick={doSaveEditor} disabled={editorBusy} className={btnPrimary}>{editorBusy ? "Saving…" : "Save"}</button>
        </div>

        <div className="h-[calc(100%-64px)] grid grid-cols-[220px_minmax(0,1fr)_250px] xl:grid-cols-[260px_minmax(0,1fr)_280px]">
          <aside className="border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 overflow-hidden">
            <div className="grid grid-cols-5 border-b border-gray-200 dark:border-gray-800">
              {tabs.map((tab) => (
                <button key={tab.id} onClick={() => setEditorTab(tab.id)} className={`py-3 text-[10px] xl:text-xs font-semibold border-b-2 ${editorTab === tab.id ? "border-blue-600 text-blue-600" : "border-transparent text-gray-500"}`}>
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="p-3 h-[calc(100%-49px)] overflow-y-auto">
              {editorTab === "elements" && (
                <div className="grid grid-cols-2 gap-2">
                  {elementItems.map((item) => (
                    <button key={item} onClick={() => insertElement(item)} className="aspect-[5/4] rounded-lg border border-gray-200 dark:border-gray-800 p-2 text-left hover:border-blue-400 hover:bg-blue-50/50 dark:hover:bg-blue-900/10 transition-colors">
                      <span className="block h-8 w-full mb-2 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-1">
                        {item.includes("table") ? (
                          <span className="grid grid-cols-4 gap-0.5 h-full">{[0,1,2,3].map((n) => <span key={n} className="border border-gray-200 dark:border-gray-700" />)}</span>
                        ) : item.includes("remarks") ? (
                          <span className="grid grid-cols-2 gap-1 h-full"><span className="border border-gray-200 dark:border-gray-700" /><span className="border border-gray-200 dark:border-gray-700" /></span>
                        ) : (
                          <span className="block h-1.5 w-3/4 mt-1 mx-auto rounded bg-gray-300 dark:bg-gray-600" />
                        )}
                      </span>
                      <span className="text-[11px] font-medium leading-tight">{item}</span>
                    </button>
                  ))}
                </div>
              )}
              {editorTab === "layouts" && (
                <div className="space-y-3">
                  {([["golden", "Golden Light reference"], ["modern", "Modern minimalist"], ["classic", "Classic academic"], ["compact", "Compact one-page"], ["colorful", "Colorful primary"]] as const).map(([key, label]) => (
                    <button key={key} onClick={() => applyLayoutPreset(key)} className="w-full p-2 rounded-lg border border-gray-200 dark:border-gray-800 text-left hover:border-blue-400">
                      <div className={`h-28 mb-2 rounded border overflow-hidden p-3 ${key === "classic" ? "border-gray-400 bg-white" : key === "colorful" ? "border-blue-200 bg-blue-50" : "border-gray-200 bg-white"}`}>
                        <div className={`h-4 mb-2 ${key === "classic" ? "border-y border-gray-400" : key === "colorful" ? "rounded bg-blue-600" : "border-b-2 border-blue-600"}`} />
                        <div className="grid grid-cols-2 gap-1 mb-2">
                          <div className="h-2 rounded bg-gray-200" /><div className="h-2 rounded bg-gray-200" />
                          <div className="h-2 rounded bg-gray-100" /><div className="h-2 rounded bg-gray-100" />
                        </div>
                        <div className="grid grid-cols-6 gap-px border border-gray-300">
                          {[0,1,2,3,4,5,6,7,8,9,10,11].map((n) => <div key={n} className={`h-3 ${n < 6 ? "bg-blue-100" : "bg-white"}`} />)}
                        </div>
                        <div className="grid grid-cols-4 gap-1 mt-2">
                          {[0,1,2,3].map((n) => <div key={n} className={`h-5 rounded ${key === "colorful" ? "bg-blue-100" : "border border-gray-200"}`} />)}
                        </div>
                      </div>
                      <span className="text-xs font-semibold">{label}</span>
                    </button>
                  ))}
                </div>
              )}
              {editorTab === "design" && (
                <div className="space-y-4">
                  <label className="block text-xs font-semibold">Primary color<input type="color" value={primaryColor} onChange={(e) => applyTheme(e.target.value, secondaryColor, headingFont, bodyFont)} className="mt-2 w-full h-9 rounded border-0" /></label>
                  <label className="block text-xs font-semibold">Secondary color<input type="color" value={secondaryColor} onChange={(e) => applyTheme(primaryColor, e.target.value, headingFont, bodyFont)} className="mt-2 w-full h-9 rounded border-0" /></label>
                  <label className="block text-xs font-semibold">Heading font<select value={headingFont} onChange={(e) => applyTheme(primaryColor, secondaryColor, e.target.value, bodyFont)} className="mt-2 w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-transparent px-2 py-2 text-xs"><option>Segoe UI</option><option>Georgia</option><option>Arial</option><option>Verdana</option></select></label>
                  <label className="block text-xs font-semibold">Body font<select value={bodyFont} onChange={(e) => applyTheme(primaryColor, secondaryColor, headingFont, e.target.value)} className="mt-2 w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-transparent px-2 py-2 text-xs"><option>Segoe UI</option><option>Georgia</option><option>Arial</option><option>Verdana</option></select></label>
                </div>
              )}
              {editorTab === "layers" && (
                <div className="space-y-1">
                  {["Report header", "Student information", "Academic session", "Academic results table", "Performance summary", "Remarks", "Footer"].map((layer, index) => (
                    <button key={layer} onClick={() => setEditorTab("elements")} className="w-full flex items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-gray-100 dark:hover:bg-gray-800"><span className="text-gray-400">{index + 1}</span><span className="flex-1 text-left">{layer}</span></button>
                  ))}
                </div>
              )}
              {editorTab === "data" && (
                <div className="space-y-3">
                  <p className={`text-[11px] leading-relaxed ${muted}`}>
                    Editable defaults used on generated report cards. A class's
                    assigned form teacher is filled automatically when available.
                  </p>
                  {([
                    ["formTeacherName", "Form teacher name", "Fallback when no class teacher is assigned"],
                    ["teacherRemark", "Form teacher's remarks", "Default comment"],
                    ["principalName", "Principal's name", "School/template default"],
                    ["principalRemark", "Principal's remarks", "Default comment"],
                    ["nextTermBegins", "Next term begins", "Date or display text"],
                  ] as const).map(([field, label, placeholder]) => (
                    <label key={field} className="block text-xs font-semibold">
                      {label}
                      {field === "teacherRemark" || field === "principalRemark" ? (
                        <textarea
                          rows={3}
                          value={reportCardDefaults[field]}
                          placeholder={placeholder}
                          onChange={(event) =>
                            updateReportCardDefault(field, event.target.value)
                          }
                          className={`mt-1.5 w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2.5 py-2 text-xs font-normal ${
                            dark ? "bg-gray-900 text-white" : "bg-white text-gray-900"
                          }`}
                        />
                      ) : (
                        <input
                          value={reportCardDefaults[field]}
                          placeholder={placeholder}
                          onChange={(event) =>
                            updateReportCardDefault(field, event.target.value)
                          }
                          className={`mt-1.5 w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2.5 py-2 text-xs font-normal ${
                            dark ? "bg-gray-900 text-white" : "bg-white text-gray-900"
                          }`}
                        />
                      )}
                    </label>
                  ))}
                  <label className="block text-xs font-semibold">
                    Principal's signature
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={signatureUploading}
                      onChange={uploadPrincipalSignature}
                      className={`mt-1.5 w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2.5 py-2 text-xs font-normal ${
                        dark ? "bg-gray-900 text-white" : "bg-white text-gray-900"
                      }`}
                    />
                    <span className={`mt-1 block text-[10px] font-normal ${muted}`}>
                      {signatureUploading
                        ? "Uploading signature..."
                        : "PNG, JPG or WEBP, up to 5MB. Used by default on report cards."}
                    </span>
                  </label>
                  {reportCardDefaults.principalSignature && (
                    <div className="flex items-center gap-3 rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                      {/^https:\/\/res\.cloudinary\.com\//i.test(reportCardDefaults.principalSignature) ? (
                        <img
                          src={reportCardDefaults.principalSignature}
                          alt="Current principal signature"
                          className="h-12 max-w-36 object-contain"
                        />
                      ) : (
                        <span className="min-w-0 flex-1 truncate text-xs font-normal">
                          {reportCardDefaults.principalSignature}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => updateReportCardDefault("principalSignature", "")}
                        className="shrink-0 text-[10px] font-semibold text-red-600 hover:text-red-700"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                  {!/^https:\/\/res\.cloudinary\.com\//i.test(reportCardDefaults.principalSignature) && (
                    <input
                      value={reportCardDefaults.principalSignature}
                      placeholder="Or enter a text signature"
                      onChange={(event) =>
                        updateReportCardDefault("principalSignature", event.target.value)
                      }
                      className={`w-full rounded-lg border border-gray-200 dark:border-gray-700 px-2.5 py-2 text-xs font-normal ${
                        dark ? "bg-gray-900 text-white" : "bg-white text-gray-900"
                      }`}
                    />
                  )}
                </div>
              )}
            </div>
          </aside>

          <main className="relative overflow-auto bg-[#eef1f5] dark:bg-[#111827]">
            <div className="sticky top-0 z-20 h-11 flex items-center justify-center gap-2 border-b border-gray-200/80 dark:border-gray-800 bg-white/90 dark:bg-gray-950/90 backdrop-blur">
              <button onClick={() => setEditorZoom((z) => Math.max(40, z - 10))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Zoom out"><MinusIcon className="h-4 w-4" /></button>
              <span className="w-12 text-center text-xs font-semibold">{editorZoom}%</span>
              <button onClick={() => setEditorZoom((z) => Math.min(150, z + 10))} className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800" aria-label="Zoom in"><PlusIcon className="h-4 w-4" /></button>
              <button onClick={() => setEditorZoom(72)} className="ml-2 text-xs text-gray-500 hover:text-blue-600">Fit</button>
              <span className="ml-3 text-xs text-gray-500">Drag sections to reposition</span>
              <button onClick={() => setPageOrientation((o) => o === "portrait" ? "landscape" : "portrait")} className="ml-3 text-xs text-gray-500 hover:text-blue-600">{pageOrientation === "portrait" ? "A4 Portrait" : "A4 Landscape"}</button>
            </div>
            <div className="min-h-[calc(100%-44px)] flex justify-center py-8 px-6">
              <div className={`relative bg-white shadow-[0_12px_40px_rgba(15,23,42,.16)] overflow-hidden ${pageOrientation === "portrait" ? "w-[794px] h-[1123px]" : "w-[1123px] h-[794px]"}`} style={{ transform: `scale(${editorZoom / 72})`, transformOrigin: "top center" }}>
                {editorHtml || editorCss ? (
                  <iframe
                    ref={editorIframeRef}
                    title="Report card canvas"
                    srcDoc={editorPreview || `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${editorCss}</style></head><body>${editorHtml}</body></html>`}
                    sandbox="allow-same-origin"
                    onLoad={(event) => {
                      const doc = event.currentTarget.contentDocument;
                      if (doc) attachEditorInteractions(doc);
                    }}
                    className="w-full h-full border-0 bg-white"
                  />
                ) : (
                  <div className="h-full flex items-center justify-center text-sm text-gray-400">Add elements to build this report card</div>
                )}
              </div>
            </div>
          </main>

          <aside className="border-l border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 p-4 overflow-y-auto">
            <div className="flex items-center justify-between mb-4"><h3 className="text-sm font-bold">{selectedSectionIndex === null ? "Page properties" : `Section: ${selectedSectionName}`}</h3><span className="text-[10px] px-2 py-1 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-500">A4</span></div>
            {selectedSectionIndex !== null && (
              <div className="mb-4 space-y-3 rounded-lg border border-blue-200 dark:border-blue-900 p-3">
                <p className="text-xs text-gray-500">
                  {selectedSectionIndices.length > 1
                    ? `${selectedSectionIndices.length} sections selected. Change styles for all, or group them to move them together.`
                    : `Selected ${selectedElementName || "element"} — edit its appearance or HTML. Ctrl/Cmd-click sections to multi-select.`}
                </p>
                <div className="space-y-3 rounded-md bg-gray-50 dark:bg-gray-900 p-3">
                  <p className="text-[11px] font-semibold">Element appearance</p>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      ["Text color", "color"],
                      ["Background color", "backgroundColor"],
                      ["Border color", "borderColor"],
                    ] as const).map(([label, property]) => (
                      <label key={property} className="text-[10px] text-gray-500">
                        {label}
                        <input
                          type="color"
                          value={elementStyles[property]}
                          onChange={(event) =>
                            updateSelectedElementStyle(property, event.target.value)
                          }
                          className="mt-1 h-8 w-full rounded border-0"
                        />
                      </label>
                    ))}
                    <label className="text-[10px] text-gray-500">
                      Font size (px)
                      <input
                        type="number"
                        min="6"
                        max="72"
                        value={elementStyles.fontSize}
                        onChange={(event) =>
                          updateSelectedElementStyle(
                            "fontSize",
                            `${event.target.value}px`,
                            event.target.value,
                          )
                        }
                        className="mt-1 w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-1.5 text-xs"
                      />
                    </label>
                    <label className="text-[10px] text-gray-500">
                      Font family
                      <select
                        value={elementStyles.fontFamily}
                        onChange={(event) =>
                          updateSelectedElementStyle("fontFamily", event.target.value)
                        }
                        className="mt-1 w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-2 text-xs"
                      >
                        <option>Segoe UI</option>
                        <option>Arial</option>
                        <option>Georgia</option>
                        <option>Verdana</option>
                      </select>
                    </label>
                    <label className="text-[10px] text-gray-500">
                      Font weight
                      <select
                        value={elementStyles.fontWeight}
                        onChange={(event) =>
                          updateSelectedElementStyle("fontWeight", event.target.value)
                        }
                        className="mt-1 w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-2 text-xs"
                      >
                        <option value="400">Regular</option>
                        <option value="600">Semi-bold</option>
                        <option value="700">Bold</option>
                      </select>
                    </label>
                    <label className="text-[10px] text-gray-500">
                      Text alignment
                      <select
                        value={elementStyles.textAlign}
                        onChange={(event) =>
                          updateSelectedElementStyle("textAlign", event.target.value)
                        }
                        className="mt-1 w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-2 text-xs"
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                        <option value="justify">Justify</option>
                      </select>
                    </label>
                    <label className="text-[10px] text-gray-500">
                      Font style
                      <select
                        value={elementStyles.fontStyle}
                        onChange={(event) =>
                          updateSelectedElementStyle("fontStyle", event.target.value)
                        }
                        className="mt-1 w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-2 text-xs"
                      >
                        <option value="normal">Normal</option>
                        <option value="italic">Italic</option>
                      </select>
                    </label>
                  </div>
                </div>
                {selectedSectionIndices.length > 1 && (
                  <button onClick={groupSelectedSections} className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-semibold text-white">
                    Group {selectedSectionIndices.length} sections
                  </button>
                )}
                {selectedSectionIndices.length === 1 && selectedSectionName.startsWith("Group") && (
                  <button onClick={ungroupSelectedSection} className="w-full rounded-lg border border-gray-200 py-2 text-xs font-semibold">
                    Ungroup sections
                  </button>
                )}
                <textarea
                  aria-label="Selected section content"
                  value={selectedSectionContent}
                  onChange={(e) => setSelectedSectionContent(e.target.value)}
                  spellCheck={false}
                  className="w-full h-40 resize-y rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 px-3 py-2 font-mono text-[10px]"
                />
                <button onClick={applySelectedSection} className="w-full rounded-lg bg-blue-600 py-2 text-xs font-semibold text-white">Apply section changes</button>
                <button onClick={deleteSelectedSection} className="w-full rounded-lg border border-red-200 py-2 text-xs font-semibold text-red-600 hover:bg-red-50">Delete section</button>
              </div>
            )}
            <div className="space-y-4">
              <label className="block text-xs font-medium">Orientation<select value={pageOrientation} onChange={(e) => setPageOrientation(e.target.value as "portrait" | "landscape")} className="mt-2 w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-transparent px-3 py-2 text-xs"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
              <label className="block text-xs font-medium">Primary color<input type="color" value={primaryColor} onChange={(e) => applyTheme(e.target.value, secondaryColor, headingFont, bodyFont)} className="mt-2 w-full h-9 rounded border-0" /></label>
              <label className="block text-xs font-medium">Template HTML<textarea value={editorHtml} onChange={(e) => updateEditorHtml(e.target.value)} spellCheck={false} className="mt-2 w-full h-36 resize-y rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 px-3 py-2 font-mono text-[10px]" /></label>
              <label className="block text-xs font-medium">Custom CSS<textarea value={editorCss} onChange={(e) => updateEditorCss(e.target.value)} spellCheck={false} className="mt-2 w-full h-32 resize-y rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 px-3 py-2 font-mono text-[10px]" /></label>
            </div>
          </aside>
        </div>
        {editorPreviewMode && (
          <div className="fixed inset-0 z-[100] flex flex-col bg-slate-950/95 text-white">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-5">
              <div>
                <h2 className="text-sm font-semibold">{active?.name || "Report card preview"}</h2>
                <p className="text-[11px] text-gray-400">A4 {pageOrientation} · Sample student data · Drag elements to reposition</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="hidden text-xs text-amber-300 sm:inline">
                  {editorDirty ? "Unsaved changes" : "All changes saved"}
                </span>
                <button
                  onClick={doSaveEditor}
                  disabled={!editorDirty || editorBusy}
                  className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {editorBusy ? "Saving…" : "Save changes"}
                </button>
                <button
                  onClick={() => setEditorPreviewMode(false)}
                  className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm hover:bg-white/20"
                >
                  <XMarkIcon className="h-4 w-4" /> Close preview
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
              {(() => {
                const pageWidth = pageOrientation === "portrait" ? 794 : 1123;
                const pageHeight = pageOrientation === "portrait" ? 1123 : 794;
                return (
                  <div
                    className="relative shrink-0 bg-white shadow-2xl"
                    style={{
                      width: `${pageWidth * fullscreenPreviewScale}px`,
                      height: `${pageHeight * fullscreenPreviewScale}px`,
                    }}
                  >
                    <iframe
                      title="Fullscreen A4 report card preview"
                      srcDoc={editorPreview}
                      sandbox="allow-same-origin"
                      onLoad={(event) => {
                        const doc = event.currentTarget.contentDocument;
                        if (doc) attachEditorInteractions(doc);
                      }}
                      className="absolute left-0 top-0 border-0 bg-white"
                      style={{
                        width: `${pageWidth}px`,
                        height: `${pageHeight}px`,
                        transform: `scale(${fullscreenPreviewScale})`,
                        transformOrigin: "top left",
                      }}
                    />
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </div>
    );
  };
  // =========================== COMPARE ===========================
  const renderCompare = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold flex-1 min-w-0 truncate">
          {active?.name}{" "}
          <span className={`text-sm font-normal ${muted}`}>
            (v{active?.version})
          </span>
        </h2>
        {active?.status === "APPROVED" && (
          <span className="text-xs px-2 py-1 rounded-full font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
            Approved
          </span>
        )}
        {/* mobile tabs */}
        <div className="md:hidden flex rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700">
          {(["original", "preview"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setMobileTab(t)}
              className={`px-4 py-2 text-sm font-medium ${
                mobileTab === t
                  ? "bg-blue-600 text-white"
                  : dark
                  ? "text-gray-300"
                  : "text-gray-600"
              }`}
            >
              {t === "original" ? "Original" : "AI Preview"}
            </button>
          ))}
        </div>
        {/* zoom */}
        <div
          className={`hidden md:flex items-center gap-1 rounded-xl border px-1 py-1 ${
            dark ? "border-gray-700" : "border-gray-200"
          }`}
        >
          <button
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}
            className={`px-2 rounded-lg ${
              dark ? "hover:bg-gray-700" : "hover:bg-gray-100"
            }`}
          >
            −
          </button>
          <span className="text-xs w-12 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))}
            className={`px-2 rounded-lg ${
              dark ? "hover:bg-gray-700" : "hover:bg-gray-100"
            }`}
          >
            +
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* original upload */}
        <div
          className={`${card} ${cardCls} p-4 ${
            mobileTab === "original" ? "" : "hidden md:block"
          }`}
        >
          <p
            className={`text-xs font-semibold uppercase tracking-wide mb-2 ${muted}`}
          >
            Original uploaded design
          </p>
          {active?.originalFileUrl ? (
            active.originalFileType === "pdf" ? (
              <object
                data={active.originalFileUrl}
                type="application/pdf"
                className="w-full h-[70vh] rounded-xl"
              >
                <p className={`p-4 text-sm ${muted}`}>
                  PDF preview unavailable —{" "}
                  <a
                    className="text-blue-500 underline"
                    href={active.originalFileUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    open the file
                  </a>
                  .
                </p>
              </object>
            ) : (
              <img
                src={active.originalFileUrl}
                alt="Original report card"
                className="w-full rounded-xl border border-gray-200 dark:border-gray-700"
              />
            )
          ) : (
            <p className={muted}>No original file.</p>
          )}
        </div>

        {/* AI preview */}
        <div
          className={`${card} ${cardCls} p-4 ${
            mobileTab === "preview" ? "" : "hidden md:block"
          }`}
        >
          <p
            className={`text-xs font-semibold uppercase tracking-wide mb-2 ${muted}`}
          >
            AI recreation (sample data)
          </p>
          {previewLoading ? (
            <div className="flex justify-center py-20">
              <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : previewHtml ? (
            <div className="h-[70vh] overflow-auto rounded-xl border border-gray-200 dark:border-gray-700 bg-white">
              <iframe
                title="Template preview"
                srcDoc={previewHtml}
                sandbox="allow-same-origin"
                style={{
                  width: `${100 / zoom}%`,
                  height: `${100 / zoom}%`,
                  transform: `scale(${zoom})`,
                  transformOrigin: "top left",
                  border: "none",
                  minHeight: "100%",
                }}
                className="h-full w-full"
              />
            </div>
          ) : (
            <p className={muted}>No generated template yet.</p>
          )}
        </div>
      </div>

      {active?.generationError && (
        <p className="text-sm text-rose-500 flex items-center gap-2">
          <ExclamationTriangleIcon className="h-4 w-4" />{" "}
          {active.generationError}
        </p>
      )}

      {/* actions */}
      <div className="flex flex-wrap gap-3 justify-end">
        {active && (
          <button
            onClick={() => loadAndOpenEditor(active)}
            className={btnGhost}
          >
            Edit layout
          </button>
        )}
        <button
          onClick={() => {
            setView("dashboard");
            loadTemplates();
          }}
          className={btnGhost}
        >
          Back
        </button>
        {active?.status !== "APPROVED" && (
          <>
            <button
              onClick={() => setShowCorrection(true)}
              disabled={busy !== null || !previewHtml}
              className={btnGhost}
            >
              <SparklesIcon className="h-4 w-4" />{" "}
              {busy === "correct" ? "Applying…" : "Request AI Correction"}
            </button>
            <button
              onClick={doRegenerate}
              disabled={busy !== null}
              className={btnGhost}
            >
              <ArrowPathIcon
                className={`h-4 w-4 ${busy === "regen" ? "animate-spin" : ""}`}
              />{" "}
              {busy === "regen" ? "Regenerating…" : "Regenerate"}
            </button>
            <button
              onClick={doApprove}
              disabled={busy !== null || !previewHtml}
              className={btnPrimary}
            >
              <CheckBadgeIcon className="h-4 w-4" />{" "}
              {busy === "approve" ? "Approving…" : "Accept Template"}
            </button>
          </>
        )}
        {active?.status === "APPROVED" && (
          <button onClick={() => setView("assign")} className={btnPrimary}>
            <UserGroupIcon className="h-4 w-4" /> Assign to Classes
          </button>
        )}
      </div>

      {/* correction modal */}
      <AnimatePresence>
        {showCorrection && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowCorrection(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-md z-50"
            />
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className={`w-full max-w-lg rounded-3xl shadow-2xl p-6 ${
                  dark ? "bg-gray-900 text-white" : "bg-white"
                }`}
              >
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-lg font-bold">Request AI correction</h3>
                  <button
                    onClick={() => setShowCorrection(false)}
                    className={`p-1 rounded-full ${
                      dark ? "hover:bg-gray-700" : "hover:bg-gray-100"
                    }`}
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>
                <p className={`text-sm mb-3 ${muted}`}>
                  Describe what should change — e.g. "Move the logo to the
                  left", "Add a remarks column to the subject table".
                </p>
                <textarea
                  rows={4}
                  value={correctionText}
                  onChange={(e) => setCorrectionText(e.target.value)}
                  className={`w-full rounded-xl border-0 px-4 py-3 ring-1 ring-gray-200 dark:ring-gray-700 focus:ring-2 focus:ring-blue-500 ${
                    dark ? "bg-gray-800 text-white" : "bg-white text-gray-900"
                  }`}
                />
                <div className="flex justify-end gap-3 mt-4">
                  <button
                    onClick={() => setShowCorrection(false)}
                    className={btnGhost}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={doCorrect}
                    disabled={busy === "correct"}
                    className={btnPrimary}
                  >
                    {busy === "correct"
                      ? "Applying…"
                      : "Send to Edufy AI (1 token)"}
                  </button>
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>
    </div>
  );

  const renderAssignments = () => (
    <div className={`p-5 sm:p-6 ${card} ${cardCls}`}>
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h2 className="text-xl font-bold">Class template assignments</h2>
          <p className={`text-sm mt-1 ${muted}`}>
            View or edit the report template assigned to each class.
          </p>
        </div>
        <button
          onClick={() => {
            setEditingAssignmentId(null);
            setSelectedClasses([]);
            setSessionId("");
            setTerm("");
            setAssignmentType("ALL_TERMS");
            setView("dashboard");
          }}
          className={btnGhost}
        >
          Done
        </button>
      </div>

      {assignmentsLoading ? (
        <div className="flex justify-center py-10">
          <div className="h-8 w-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : existingAssignments.length === 0 ? (
        <div className={`rounded-xl border border-dashed p-8 text-center ${muted}`}>
          No class assignments yet. Assign an approved template to get started.
        </div>
      ) : (
        <div className="space-y-3">
          {existingAssignments.map((assignment) => {
            const template = templates.find((item) => item.id === assignment.templateId);
            const year = years.find((item) => item.id === assignment.academicSessionId);
            const assignedClassNames = assignment.classIds
              .map((classId) => classes.find((item) => item.id === classId)?.name || "Unknown class")
              .join(", ");
            return (
              <div
                key={assignment.id}
                className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-gray-200 dark:border-gray-700 p-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold truncate">
                      {template?.name || "Template unavailable"}
                    </p>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        assignment.isActive
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                          : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400"
                      }`}
                    >
                      {assignment.isActive ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <p className={`mt-1 text-xs ${muted}`}>
                    {assignedClassNames || "No classes"} · {year?.name || "Unknown session"} ·{" "}
                    {assignment.assignmentType === "SPECIFIC_TERM"
                      ? assignment.term || "Specific term"
                      : "All terms"}
                  </p>
                </div>
                <button
                  onClick={() => openAssignmentEditor(assignment)}
                  disabled={
                    busy === `edit-assignment:${assignment.id}` ||
                    template?.status !== "APPROVED"
                  }
                  className={btnGhost}
                >
                  {busy === `edit-assignment:${assignment.id}` ? "Opening…" : "Edit assignment"}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  // =========================== ASSIGN ===========================
  const renderAssign = () => {
    const year = years.find((y) => y.id === sessionId);
    const conflictingTemplates = new Map<string, string[]>();
    for (const assignment of existingAssignments) {
      if (
        !assignment.isActive ||
        assignment.templateId === active?.id ||
        assignment.academicSessionId !== sessionId
      ) {
        continue;
      }
      const templateName =
        templates.find((template) => template.id === assignment.templateId)
          ?.name || "another template";
      for (const classId of assignment.classIds) {
        const names = conflictingTemplates.get(classId) || [];
        if (!names.includes(templateName)) names.push(templateName);
        conflictingTemplates.set(classId, names);
      }
    }
    return (
      <div className={`max-w-3xl mx-auto p-6 ${card} ${cardCls}`}>
        <h2 className="text-xl font-bold flex items-center gap-2">
          <UserGroupIcon className="h-6 w-6 text-indigo-500" />
          {editingAssignmentId ? "Edit assignment" : "Assign"} "{active?.name}"
        </h2>
        <p className={`text-sm mt-1 ${muted}`}>
          Every student in an assigned class gets their report card rendered in
          this template. Unassigned classes keep the default report card.
        </p>
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
          Selecting a class that already has a template replaces it for this
          session. Other classes assigned to the previous template stay unchanged.
        </p>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={`block text-sm font-medium mb-1.5`}>
              Academic session
            </label>
            <select
              value={sessionId}
              onChange={(e) => {
                setSessionId(e.target.value);
                const y = years.find((yy) => yy.id === e.target.value);
                setTerm(y?.terms?.[0]?.name || "");
              }}
              className={`w-full rounded-xl border-0 px-4 py-3 ring-1 ring-gray-200 dark:ring-gray-700 ${
                dark ? "bg-gray-800 text-white" : "bg-white"
              }`}
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                  {y.isActive ? " (active)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={`block text-sm font-medium mb-1.5`}>
              Applies to
            </label>
            <select
              value={assignmentType}
              onChange={(e) =>
                setAssignmentType(
                  e.target.value as "ALL_TERMS" | "SPECIFIC_TERM",
                )
              }
              className={`w-full rounded-xl border-0 px-4 py-3 ring-1 ring-gray-200 dark:ring-gray-700 ${
                dark ? "bg-gray-800 text-white" : "bg-white"
              }`}
            >
              <option value="ALL_TERMS">
                All terms of {year?.name || "the session"}
              </option>
              <option value="SPECIFIC_TERM">One specific term</option>
            </select>
          </div>
          {assignmentType === "SPECIFIC_TERM" && (
            <div>
              <label className={`block text-sm font-medium mb-1.5`}>Term</label>
              <select
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                className={`w-full rounded-xl border-0 px-4 py-3 ring-1 ring-gray-200 dark:ring-gray-700 ${
                  dark ? "bg-gray-800 text-white" : "bg-white"
                }`}
              >
                {(year?.terms || []).map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <p className={`text-sm font-medium mt-5 mb-2`}>Classes</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
          {classes.map((c) => {
            const replacedTemplates = conflictingTemplates.get(c.id) || [];
            const conflict = replacedTemplates.length > 0;
            const sel = selectedClasses.includes(c.id);
            return (
              <button
                key={c.id}
                onClick={() => {
                  if (sel) {
                    setSelectedClasses((selected) =>
                      selected.filter((classId) => classId !== c.id),
                    );
                  } else {
                    setSelectedClasses((selected) => [...selected, c.id]);
                  }
                }}
                className={`relative p-3 rounded-xl border text-left text-sm transition-all ${
                  sel
                    ? "border-blue-500 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-semibold"
                    : dark
                    ? "border-gray-700 hover:border-gray-500"
                    : "border-gray-200 hover:border-gray-400"
                } ${
                  conflict && !sel
                    ? "border-amber-400 bg-amber-50/60 dark:bg-amber-900/10"
                    : ""
                }`}
              >
                {c.name}
                {(c.arms?.length || 0) > 0 && (
                  <span className={`block text-xs ${muted}`}>
                    {c.arms!.map((a) => a.letter).join(", ")}
                  </span>
                )}
                {conflict && (
                  <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">
                    Replaces: {replacedTemplates.join(", ")}
                  </span>
                )}
                {conflict && (
                  <span className="absolute top-1.5 right-1.5">
                    <ExclamationTriangleIcon className="h-4 w-4 text-amber-500" />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button
            onClick={() => {
              setEditingAssignmentId(null);
              setSelectedClasses([]);
              setView(editingAssignmentId ? "assignments" : "dashboard");
            }}
            className={btnGhost}
          >
            Cancel
          </button>
          <button
            onClick={doAssign}
            disabled={busy === "assign"}
            className={btnPrimary}
          >
            {busy === "assign"
              ? editingAssignmentId
                ? "Saving…"
                : "Assigning…"
              : editingAssignmentId
                ? "Save assignment"
                : `Assign ${selectedClasses.length || ""} class${
                    selectedClasses.length === 1 ? "" : "es"
                  }`}
          </button>
        </div>
      </div>
    );
  };

  // ------------------------------------------------------------ page shell

  return (
    <div
      className={`min-h-screen ${
        dark
          ? "bg-[#0B1120] text-gray-100"
          : "bg-gradient-to-br from-blue-50 via-white to-blue-50 text-gray-900"
      }`}
    >
      <div className={`${view === "editor" ? "w-full" : "max-w-7xl mx-auto"} px-4 sm:px-6 lg:px-8 ${view === "editor" ? "py-0" : "py-6 sm:py-10"}`}>
        {/* header */}
        {view !== "editor" && <div className="flex items-center gap-3 mb-6">
          {view !== "dashboard" && (
            <button
              onClick={() => {
                setView("dashboard");
                loadTemplates();
              }}
              className={`p-2 rounded-full ${
                dark ? "hover:bg-white/10" : "hover:bg-gray-200/60"
              }`}
              aria-label="Back"
            >
              <ArrowLeftIcon className="h-5 w-5" />
            </button>
          )}
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold bg-gradient-to-r from-violet-600 to-fuchsia-600 dark:from-violet-400 dark:to-fuchsia-300 bg-clip-text text-transparent">
              Report Designer
            </h1>
            <p className={`text-sm mt-0.5 ${muted}`}>
              Upload a report card — Edufy AI recreates it with your school's
              live data.
            </p>
          </div>
        </div>}

        <AnimatePresence mode="wait">
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
          >
            {view === "dashboard" && renderDashboard()}
            {view === "upload" && renderUpload()}
            {view === "generating" && renderGenerating()}
            {view === "compare" && renderCompare()}
            {view === "assign" && renderAssign()}
            {view === "assignments" && renderAssignments()}
            {view === "editor" && renderEditor()}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
