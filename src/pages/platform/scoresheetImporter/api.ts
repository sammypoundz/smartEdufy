// Shared types + helpers for the AI Scoresheet Importer (Super Admin console).
import platformApi from "../../../utils/platformApi";

export interface AssessmentComponent {
  key: string;
  label: string;
  maxMark: number;
}

export interface CompilerRow {
  rowRef: string;
  extractedName: string;
  extractedAdmissionNo: string | null;
  studentId: string | null;
  matchType:
    | "ADMISSION_NUMBER"
    | "EXACT_NAME"
    | "FUZZY_NAME"
    | "UNMATCHED"
    | "PENDING_CONFIRM";
  scores: Record<string, number | null>;
  total: number | null;
  confidence: "high" | "medium" | "low";
  unreadable: string[];
  flags: string[];
  edited: boolean;
}

export interface SchoolContext {
  school: { id: string; name: string };
  classes: { id: string; name: string }[];
  arms: { id: string; label: string; classId: string }[];
  academicYears: {
    id: string;
    name: string;
    isActive: boolean;
    terms: { id: string; name: string }[];
  }[];
  assessmentFormats: { name: string; ca: number; exam: number }[];
  subjectsByArm: Record<string, { id: string; name: string }[]>;
}

export interface ArmContext {
  students: { id: string; name: string; admissionNumber: string | null }[];
  existingResults: {
    studentId: string;
    ca1?: number;
    ca2?: number;
    ca3?: number;
    exam?: number;
    total?: number;
    grade?: string;
  }[];
}

export interface ImportJob {
  id: string;
  importRef: string;
  status: string;
  schoolId: string;
  classId: string;
  armId: string;
  subjectId: string;
  academicYearId: string;
  term: string;
  originalFileUrl: string;
  originalFileName: string;
  originalFileType: string;
  extraction: { components: AssessmentComponent[]; rows: CompilerRow[] } | null;
}

export async function fetchSchoolContext(
  schoolId: string,
): Promise<SchoolContext> {
  return (await platformApi.get(`/scoresheet-imports/context/${schoolId}`))
    .data;
}

export async function fetchArmContext(params: {
  armId: string;
  subjectId?: string;
  term?: string;
  academicYearId?: string;
}): Promise<ArmContext> {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v) as [string, string][],
  ).toString();
  return (await platformApi.get(`/scoresheet-imports/arm-context?${qs}`)).data;
}

export async function fetchImportJob(id: string): Promise<ImportJob> {
  return (await platformApi.get(`/scoresheet-imports/${id}`)).data;
}

export async function saveDraft(
  id: string,
  rows: CompilerRow[],
  status?: "DRAFT" | "REVIEW",
) {
  return (
    await platformApi.patch(`/scoresheet-imports/${id}`, {
      rows: rows.map((r) => ({
        rowRef: r.rowRef,
        studentId: r.studentId,
        matchType: r.matchType,
        scores: r.scores,
        confidence: r.confidence,
        flags: r.flags,
        edited: r.edited,
        extractedName: r.extractedName,
        extractedAdmissionNo: r.extractedAdmissionNo,
      })),
      ...(status ? { status } : {}),
    })
  ).data;
}

export async function publishImport(id: string, confirmedOverwrite: boolean) {
  return (
    await platformApi.post(`/scoresheet-imports/${id}/publish`, {
      confirmedOverwrite,
    })
  ).data as {
    scoresSaved: number;
    recordsSkipped: number;
    conflicts: number;
  };
}

/** Recalculate a row's total from its assessment components. */
export function recalcRowTotal(
  row: CompilerRow,
  components: AssessmentComponent[],
) {
  let total = 0;
  let any = false;
  for (const c of components) {
    const v = row.scores[c.key];
    if (v !== null && v !== undefined) {
      total += v;
      any = true;
    }
  }
  row.total = any ? total : null;
}
