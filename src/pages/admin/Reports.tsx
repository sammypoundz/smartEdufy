import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useAcademicSession } from '../../contexts/AcademicSessionContext';
import { api } from '../../utils/api';
import { API_BASE_URL } from '../../config/server';
import { fetchGradingData, resolveClassScales, computeGradeWithScales } from '../../utils/grading';
import type { GradingScale, GradingScaleGroup } from '../../utils/grading';
import { formatArm } from '../../utils/arm';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import {
  DocumentArrowDownIcon,
  EyeIcon,
  PrinterIcon,
  SparklesIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';

const toNumber = (value: string | number | null | undefined): number => {
  if (typeof value === 'number') return isNaN(value) ? 0 : value;
  const num = Number(value);
  return isNaN(num) ? 0 : num;
};

interface Class { id: string; name: string; gradingScaleGroup?: { id: string; name: string } | null; }
interface Arm { id: string; letter: string; }
interface Subject { id: string; name: string; }
interface Student { id: string; name: string; admissionNumber?: string; }

interface ApiResult {
  studentId: string;
  ca: string | number;
  ca1?: string | number;
  ca2?: string | number;
  ca3?: string | number;
  exam: string | number;
  total: string | number;
  grade: string;
}

interface SubjectResult {
  subjectId: string;
  subjectName: string;
  ca1: number;
  ca2: number;
  ca3: number;
  ca: number;
  exam: number;
  total: number;
  grade: string;
}

interface StudentResultCard {
  studentId: string;
  studentName: string;
  admissionNumber?: string;
  subjects: SubjectResult[];
  totalScore: number;
  average: number;
  overallGrade: string;
}

interface ReportCardStudentDetails {
  formTeacherName: string;
  teacherRemark: string;
  principalName: string;
  principalRemark: string;
  principalSignature: string;
  nextTermBegins: string;
}

const EMPTY_REPORT_CARD_STUDENT_DETAILS: ReportCardStudentDetails = {
  formTeacherName: '',
  teacherRemark: '',
  principalName: '',
  principalRemark: '',
  principalSignature: '',
  nextTermBegins: '',
};

// Type for Excel rows – CA and Exam can be number or string (for empty cells)
interface ExcelRow {
  Subject: string;
  '1CA': number | string;
  '2CA': number | string;
  '3CA': number | string;
  'CA Total': number | string;
  Exam: number | string;
  Total: number;
  Grade: string;
}

const TERMS = ['First Term', 'Second Term', 'Third Term'];
const A4_WIDTH_PX = (210 * 96) / 25.4;
const A4_HEIGHT_PX = (297 * 96) / 25.4;
const A4_PRINT_PADDING_MM = 8;
const A4_PRINT_PADDING_PX = (A4_PRINT_PADDING_MM * 96) / 25.4;

const sanitiseFileName = (name: string) => name.replace(/[\\/*?:"<>|]/g, '_').slice(0, 200);

const waitForPrintResources = async (doc: Document) => {
  await Promise.all(Array.from(doc.images).map(image => image.complete
    ? Promise.resolve()
    : new Promise<void>(resolve => {
      image.onload = () => resolve();
      image.onerror = () => resolve();
    })));
  await doc.fonts.ready;
};

const fitReportCardsToA4 = (doc: Document) => {
  const style = doc.createElement('style');
  style.textContent = '@page { size: A4 portrait; margin: 0; }';
  doc.head.appendChild(style);
  const findRoot = (container: HTMLElement) =>
    container.querySelector<HTMLElement>('.rc, .legacy-result-card') ||
    (container.children.length === 1
      ? container.firstElementChild as HTMLElement | null
      : null);

  const pageWrappers = Array.from(
    doc.querySelectorAll<HTMLElement>('.report-card-print-page'),
  );
  const roots = pageWrappers.length
    ? pageWrappers
      .map(page => {
        page.style.position = 'relative';
        page.style.width = '210mm';
        page.style.height = '297mm';
        page.style.overflow = 'hidden';
        page.style.breakAfter = 'page';
        page.style.pageBreakAfter = 'always';
        return findRoot(page);
      })
      .filter((root): root is HTMLElement => root !== null)
    : [findRoot(doc.body)].filter(
      (root): root is HTMLElement => root !== null,
    );

  if (pageWrappers.length) {
    const lastPage = pageWrappers[pageWrappers.length - 1];
    lastPage.style.breakAfter = 'auto';
    lastPage.style.pageBreakAfter = 'auto';
  }

  doc.documentElement.style.margin = '0';
  doc.documentElement.style.padding = '0';
  doc.documentElement.style.width = '210mm';
  doc.body.style.margin = '0';
  doc.body.style.padding = '0';
  doc.body.style.width = '210mm';
  doc.body.style.position = 'relative';
  if (pageWrappers.length) {
    doc.body.style.height = 'auto';
    doc.body.style.overflow = 'visible';
  } else if (roots.length) {
    doc.body.style.height = '297mm';
    doc.body.style.overflow = 'hidden';
  } else {
    doc.body.style.height = 'auto';
    doc.body.style.overflow = 'visible';
  }

  roots.forEach(root => {
    root.style.position = 'absolute';
    root.style.top = `${A4_PRINT_PADDING_MM}mm`;
    root.style.left = `${A4_PRINT_PADDING_MM}mm`;
    root.style.margin = '0';
    root.style.transformOrigin = 'top left';
  });

  const layoutEvent = doc.createEvent('Event');
  layoutEvent.initEvent('report-card:layout', false, false);
  doc.defaultView?.dispatchEvent(layoutEvent);

  roots.forEach(root => {
    const width = Math.max(root.scrollWidth, root.offsetWidth);
    const height = Math.max(root.scrollHeight, root.offsetHeight);
    const availableWidth = A4_WIDTH_PX - A4_PRINT_PADDING_PX * 2;
    const availableHeight = A4_HEIGHT_PX - A4_PRINT_PADDING_PX * 2;
    const scale = Math.min(1, availableWidth / width, availableHeight / height);
    root.style.transform = `scale(${scale * 0.995})`;
  });
};

export default function AdminReports() {
  const { theme } = useTheme();
  const { token } = useAuth();
  const { academicYears } = useAcademicSession();

  const [classes, setClasses] = useState<Class[]>([]);
  const [arms, setArms] = useState<Arm[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);

  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedArmId, setSelectedArmId] = useState('');
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState('');
  const [selectedTerm, setSelectedTerm] = useState(TERMS[0]);

  const [resultCards, setResultCards] = useState<StudentResultCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [armDataLoading, setArmDataLoading] = useState(false);
  const [selectedCard, setSelectedCard] = useState<StudentResultCard | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [printingAll, setPrintingAll] = useState(false);
  const [downloadingSingle, setDownloadingSingle] = useState<string | null>(null);
  const [templatePreviewLoading, setTemplatePreviewLoading] = useState(false);
  const [reportCardDetails, setReportCardDetails] = useState<ReportCardStudentDetails>(
    EMPTY_REPORT_CARD_STUDENT_DETAILS,
  );
  const [showDetailsEditor, setShowDetailsEditor] = useState(false);
  const [savingDetails, setSavingDetails] = useState(false);
  const armFetchRequestRef = useRef(0);
  const studentsFetchRequestRef = useRef(0);
  const subjectsFetchRequestRef = useRef(0);
  const armDataRequestRef = useRef(0);
  const resultFetchRequestRef = useRef(0);

  // The backend resolves a class assignment first, then the school default.
  const [assignedTemplate, setAssignedTemplate] = useState<{ id: string; name: string; version: number } | null>(null);
  const [templateHtml, setTemplateHtml] = useState<string | null>(null); // bound HTML for the open card

  useEffect(() => {
    if (!token || !selectedClassId || !selectedAcademicYearId || !selectedTerm) {
      setAssignedTemplate(null);
      return;
    }
    (async () => {
      try {
        const res = await api.get(
          `/report-templates/class/${selectedClassId}?academicSessionId=${encodeURIComponent(selectedAcademicYearId)}&term=${encodeURIComponent(selectedTerm)}`,
          token,
        );
        if (!res.ok) { setAssignedTemplate(null); return; }
        const data = await res.json();
        setAssignedTemplate(data.template || null);
      } catch {
        setAssignedTemplate(null);
      }
    })();
  }, [token, selectedClassId, selectedAcademicYearId, selectedTerm]);

  // Grading scales (class-assigned group takes priority over school-wide)
  const [schoolScales, setSchoolScales] = useState<GradingScale[]>([]);
  const [gradingGroups, setGradingGroups] = useState<GradingScaleGroup[]>([]);

  useEffect(() => {
    if (!token) return;
    fetchGradingData(token).then(({ schoolScales, groups }) => {
      setSchoolScales(schoolScales);
      setGradingGroups(groups);
    }).catch(() => toast.error('Failed to load grading scales'));
  }, [token]);

  const effectiveGradingScales = useMemo(() => {
    const selectedClass = classes.find(c => c.id === selectedClassId);
    return resolveClassScales(selectedClass, schoolScales, gradingGroups);
  }, [classes, selectedClassId, schoolScales, gradingGroups]);

  const computeGrade = useCallback(
    (score: number) => computeGradeWithScales(effectiveGradingScales, score),
    [effectiveGradingScales]
  );

  // ========== Data fetching ==========
  const fetchClasses = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.get('/classes', token);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      const sanitised = data.map((c: any) => ({ ...c, id: String(c.id) }));
      setClasses(sanitised);
      if (sanitised.length > 0 && !selectedClassId) setSelectedClassId(sanitised[0].id);
    } catch { toast.error('Failed to load classes'); }
  }, [token, selectedClassId]);

  const fetchArms = useCallback(async () => {
    const requestId = ++armFetchRequestRef.current;
    if (!token || !selectedClassId) {
      setArms([]);
      setSelectedArmId('');
      return;
    }
    setArms([]);
    try {
      const res = await api.get(`/classes/${selectedClassId}/arms`, token);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      const sanitised = data.map((a: any) => ({ ...a, id: String(a.id), letter: String(a.letter) }));
      if (requestId !== armFetchRequestRef.current) return;
      setArms(sanitised);
      setSelectedArmId(current =>
        sanitised.some((arm: Arm) => arm.id === current)
          ? current
          : sanitised[0]?.id || '',
      );
    } catch {
      if (requestId !== armFetchRequestRef.current) return;
      setArms([]);
      setSelectedArmId('');
      toast.error('Failed to load arms');
    }
  }, [token, selectedClassId]);

  const fetchStudents = useCallback(async () => {
    const requestId = ++studentsFetchRequestRef.current;
    if (!token || !selectedArmId) {
      setStudents([]);
      return;
    }
    setStudents([]);
    try {
      const res = await api.get(`/arms/${selectedArmId}/students`, token);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      const sanitised = data.map((s: any) => ({
        id: String(s.id),
        name: String(s.name),
        admissionNumber: s.admissionNumber ? String(s.admissionNumber) : undefined,
      }));
      if (requestId !== studentsFetchRequestRef.current) return;
      setStudents(sanitised);
    } catch {
      if (requestId !== studentsFetchRequestRef.current) return;
      setStudents([]);
      toast.error('Failed to load students');
    }
  }, [token, selectedArmId]);

  const fetchSubjects = useCallback(async () => {
    const requestId = ++subjectsFetchRequestRef.current;
    if (!token || !selectedArmId) {
      setSubjects([]);
      return;
    }
    setSubjects([]);
    try {
      const res = await api.get(`/arms/${selectedArmId}/subjects/list`, token);
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      const sanitised = data.map((sub: any) => ({ id: String(sub.id), name: String(sub.name) }));
      if (requestId !== subjectsFetchRequestRef.current) return;
      setSubjects(sanitised);
    } catch {
      if (requestId !== subjectsFetchRequestRef.current) return;
      setSubjects([]);
      toast.error('Failed to load subjects');
    }
  }, [token, selectedArmId]);

  // ========== Build result cards ==========
  const buildResultCards = useCallback(async () => {
    const requestId = ++resultFetchRequestRef.current;
    if (!selectedArmId || !selectedTerm || !selectedAcademicYearId || students.length === 0 || subjects.length === 0) {
      setResultCards([]);
      setLoading(false);
      return;
    }
    setResultCards([]);
    setLoading(true);
    try {
      const subjectResultsMap = new Map<string, Map<string, { ca1: number; ca2: number; ca3: number; ca: number; exam: number; total: number; grade: string }>>();
      let resultCount = 0;

      for (const sub of subjects) {
        if (requestId !== resultFetchRequestRef.current) return;
        const url = `/results?armId=${selectedArmId}&subjectId=${sub.id}&term=${encodeURIComponent(selectedTerm)}&academicYearId=${selectedAcademicYearId}`;
        const res = await api.get(url, token);
        if (!res.ok) throw new Error(await res.text());
        const results = (await res.json()) as ApiResult[];
        resultCount += results.length;
        const studentMap = new Map<string, { ca1: number; ca2: number; ca3: number; ca: number; exam: number; total: number; grade: string }>();
        for (const r of results) {
          studentMap.set(r.studentId, {
            ca1: toNumber(r.ca1),
            ca2: toNumber(r.ca2),
            ca3: toNumber(r.ca3),
            ca: toNumber(r.ca),
            exam: toNumber(r.exam),
            total: toNumber(r.total),
            // Recompute from the current grading scale so stale stored grades
            // never show on the card; fall back to the stored grade only if
            // the score falls outside every configured band.
            grade:
              computeGrade(toNumber(r.total)) !== '?'
                ? computeGrade(toNumber(r.total))
                : r.grade || '—',
          });
        }
        subjectResultsMap.set(sub.id, studentMap);
      }

      const cards: StudentResultCard[] = students.map(student => {
        const subjectsData: SubjectResult[] = [];
        let totalScore: number = 0;
        let subjectsWithScores: number = 0;

        for (const sub of subjects) {
          const result = subjectResultsMap.get(sub.id)?.get(student.id);
          if (result) {
            subjectsWithScores++;
            totalScore += result.total;
            subjectsData.push({
              subjectId: sub.id,
              subjectName: sub.name,
              ca1: result.ca1,
              ca2: result.ca2,
              ca3: result.ca3,
              ca: result.ca,
              exam: result.exam,
              total: result.total,
              grade: result.grade,
            });
          } else {
            subjectsData.push({
              subjectId: sub.id,
              subjectName: sub.name,
              ca1: 0,
              ca2: 0,
              ca3: 0,
              ca: 0,
              exam: 0,
              total: 0,
              grade: '—',
            });
          }
        }

        const average: number = subjectsWithScores > 0 ? totalScore / subjectsWithScores : 0;
        const overallGrade = computeGrade(average);

        return {
          studentId: student.id,
          studentName: student.name,
          admissionNumber: student.admissionNumber,
          subjects: subjectsData,
          totalScore: Number(totalScore),
          average: Number(average),
          overallGrade,
        };
      });

      if (requestId === resultFetchRequestRef.current) {
        setResultCards(resultCount > 0 ? cards : []);
      }
    } catch (err: any) {
      if (requestId === resultFetchRequestRef.current) {
        setResultCards([]);
        toast.error(err.message || 'Failed to load result cards');
      }
    } finally {
      if (requestId === resultFetchRequestRef.current) setLoading(false);
    }
  }, [selectedArmId, selectedTerm, selectedAcademicYearId, students, subjects, token, computeGrade]);

  // ========== Effects ==========
  useEffect(() => { fetchClasses(); }, [fetchClasses]);
  useEffect(() => { fetchArms(); }, [fetchArms]);
  useEffect(() => {
    const requestId = ++armDataRequestRef.current;
    resultFetchRequestRef.current += 1;
    setResultCards([]);
    if (!selectedArmId) {
      setStudents([]);
      setSubjects([]);
      setArmDataLoading(false);
      setLoading(false);
      return;
    }
    setArmDataLoading(true);
    Promise.all([fetchStudents(), fetchSubjects()]).finally(() => {
      if (requestId === armDataRequestRef.current) setArmDataLoading(false);
    });
  }, [selectedArmId, fetchStudents, fetchSubjects]);
  useEffect(() => {
    if (armDataLoading) {
      setLoading(true);
      return;
    }
    if (!selectedArmId || !selectedAcademicYearId || !selectedTerm) {
      resultFetchRequestRef.current += 1;
      setResultCards([]);
      setLoading(false);
      return;
    }
    buildResultCards();
  }, [armDataLoading, selectedArmId, selectedAcademicYearId, selectedTerm, buildResultCards]);

  useEffect(() => {
    if (academicYears.length > 0 && !selectedAcademicYearId) {
      const active = academicYears.find(y => y.isActive);
      setSelectedAcademicYearId(active?.id || academicYears[0].id);
    }
  }, [academicYears, selectedAcademicYearId]);

  // ========== Download functions – FIXED TYPE ERRORS ==========
  const downloadSingleCard = async (card: StudentResultCard) => {
    setDownloadingSingle(card.studentId);
    try {
      const rows: ExcelRow[] = card.subjects.map(sub => ({
        Subject: sub.subjectName,
        '1CA': Number(sub.ca1),
        '2CA': Number(sub.ca2),
        '3CA': Number(sub.ca3),
        'CA Total': Number(sub.ca),
        'Exam': Number(sub.exam),
        'Total': Number(sub.total),
        'Grade': sub.grade,
      }));
      rows.push({
        Subject: 'TOTAL / AVERAGE',
        '1CA': '',
        '2CA': '',
        '3CA': '',
        'CA Total': '',
        'Exam': '',
        'Total': Number(card.totalScore),
        'Grade': `${Number(card.average).toFixed(2)}% (${card.overallGrade})`,
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Results');

      const yearName = academicYears.find(y => y.id === selectedAcademicYearId)?.name || 'unknown';
      const safeStudentName = sanitiseFileName(card.studentName);
      const fileName = `${safeStudentName}_${yearName}_${selectedTerm}_result.xlsx`;

      XLSX.writeFile(wb, fileName);
      toast.success(`Downloaded: ${fileName}`);
    } catch (err: any) {
      console.error('Download single card error:', err);
      toast.error(`Download failed: ${err.message || 'Unknown error'}`);
    } finally {
      setDownloadingSingle(null);
    }
  };

  const downloadAllCards = async () => {
    if (resultCards.length === 0) {
      toast.error('No result cards to download');
      return;
    }
    setDownloadingAll(true);
    try {
      const wb = XLSX.utils.book_new();
      for (const card of resultCards) {
        const rows: ExcelRow[] = card.subjects.map(sub => ({
          Subject: sub.subjectName,
          '1CA': Number(sub.ca1),
          '2CA': Number(sub.ca2),
          '3CA': Number(sub.ca3),
          'CA Total': Number(sub.ca),
          'Exam': Number(sub.exam),
          'Total': Number(sub.total),
          'Grade': sub.grade,
        }));
        rows.push({
          Subject: 'TOTAL / AVERAGE',
          '1CA': '',
          '2CA': '',
          '3CA': '',
          'CA Total': '',
          'Exam': '',
          'Total': Number(card.totalScore),
          'Grade': `${Number(card.average).toFixed(2)}% (${card.overallGrade})`,
        });
        const ws = XLSX.utils.json_to_sheet(rows);
        let sheetName = card.studentName.slice(0, 31).replace(/[\\/*?:[\]]/g, '');
        if (!sheetName) sheetName = `Student_${card.studentId}`;
        XLSX.utils.book_append_sheet(wb, ws, sheetName);
      }
      const yearName = academicYears.find(y => y.id === selectedAcademicYearId)?.name || 'unknown';
      const safeArmId = sanitiseFileName(selectedArmId);
      const fileName = `Result_Cards_${safeArmId}_${yearName}_${selectedTerm}.xlsx`;
      XLSX.writeFile(wb, fileName);
      toast.success('All result cards downloaded');
    } catch (err: any) {
      console.error('Download all cards error:', err);
      toast.error(`Download failed: ${err.message || 'Unknown error'}`);
    } finally {
      setDownloadingAll(false);
    }
  };

  // ========== Print functions ==========
  const printAllCards = async () => {
    if (resultCards.length === 0) {
      toast.error('No result cards to print');
      return;
    }
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toast.error('Allow pop-ups to print all report cards');
      return;
    }
    setPrintingAll(true);
    try {
      const previews: string[] = [];
      const batchSize = 5;
      for (let i = 0; i < resultCards.length; i += batchSize) {
        const batch = resultCards.slice(i, i + batchSize);
        const batchPreviews = await Promise.all(batch.map(async card => {
          const res = await api.get(
            `/report-cards/student/${card.studentId}/preview?academicSessionId=${encodeURIComponent(selectedAcademicYearId)}&term=${encodeURIComponent(selectedTerm)}`,
            token,
          );
          if (!res.ok) {
            throw new Error(`Failed to load the report card for ${card.studentName}`);
          }
          const data = await res.json();
          if (typeof data.html !== 'string' || !data.html) {
            throw new Error(`No report-card template was returned for ${card.studentName}`);
          }
          return data.html as string;
        }));
        previews.push(...batchPreviews);
      }

      const parsedDocuments = previews.map(html =>
        new DOMParser().parseFromString(html, 'text/html')
      );
      const firstDocument = parsedDocuments[0];
      const pages = parsedDocuments
        .map(doc => `<section class="report-card-print-page">${doc.body.innerHTML}</section>`)
        .join('');
      printWindow.document.open();
      printWindow.document.write(`<!doctype html><html><head>
        ${firstDocument.head.innerHTML}
        <title>Report Cards - ${selectedTerm}</title>
        </head><body>${pages}</body></html>`);
      printWindow.document.close();

      await waitForPrintResources(printWindow.document);
      fitReportCardsToA4(printWindow.document);
      printWindow.focus();
      printWindow.print();
      toast.success('Report cards ready to print');
    } catch (err: any) {
      console.error('Print all error:', err);
      printWindow.close();
      toast.error(err.message || 'Failed to prepare report cards for printing');
    } finally {
      setPrintingAll(false);
    }
  };

  const openModal = async (card: StudentResultCard) => {
    setSelectedCard(card);
    setShowModal(true);
    setTemplateHtml(null);
    setShowDetailsEditor(false);
    setReportCardDetails(EMPTY_REPORT_CARD_STUDENT_DETAILS);
    if (!token) return;
    setTemplatePreviewLoading(true);
    try {
      const query = `academicSessionId=${encodeURIComponent(selectedAcademicYearId)}&term=${encodeURIComponent(selectedTerm)}`;
      const [previewResponse, detailsResponse] = await Promise.all([
        api.get(`/report-cards/student/${card.studentId}/preview?${query}`, token),
        api.get(`/report-cards/student/${card.studentId}/details?${query}`, token),
      ]);
      if (!previewResponse.ok)
        throw new Error('Could not load the report-card template');
      if (!detailsResponse.ok)
        throw new Error('Could not load this student’s report details');
      const [previewData, detailsData] = await Promise.all([
        previewResponse.json(),
        detailsResponse.json(),
      ]);
      if (typeof previewData.html !== 'string' || !previewData.html) {
        throw new Error('No report-card template was returned');
      }
      setTemplateHtml(previewData.html);
      const savedDetails = detailsData.details as Partial<ReportCardStudentDetails> | null;
      setReportCardDetails({
        formTeacherName: savedDetails?.formTeacherName || '',
        teacherRemark: savedDetails?.teacherRemark || '',
        principalName: savedDetails?.principalName || '',
        principalRemark: savedDetails?.principalRemark || '',
        principalSignature: savedDetails?.principalSignature || '',
        nextTermBegins: savedDetails?.nextTermBegins || '',
      });
    } catch (err: any) {
      setTemplateHtml(null);
      toast.error(err.message || 'Could not load the report-card template');
    } finally {
      setTemplatePreviewLoading(false);
    }
  };

  const saveReportCardDetails = async () => {
    if (!selectedCard || !token) return;
    setSavingDetails(true);
    try {
      const res = await api.put(
        `/report-cards/student/${selectedCard.studentId}/details`,
        {
          academicSessionId: selectedAcademicYearId,
          term: selectedTerm,
          details: reportCardDetails,
        },
        token,
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || 'Could not save student report details');
      }
      const previewRes = await api.get(
        `/report-cards/student/${selectedCard.studentId}/preview?academicSessionId=${encodeURIComponent(selectedAcademicYearId)}&term=${encodeURIComponent(selectedTerm)}`,
        token,
      );
      if (!previewRes.ok)
        throw new Error('Saved details, but could not refresh the preview');
      const previewData = await previewRes.json();
      setTemplateHtml(previewData.html);
      setShowDetailsEditor(false);
      toast.success('Student report details saved');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Could not save student report details',
      );
    } finally {
      setSavingDetails(false);
    }
  };

  // Print whatever is currently in the modal (template HTML or built-in card)
  // via a hidden iframe so no popup window is left behind.
  const printViaIframe = (html: string) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (!doc) {
      iframe.remove();
      toast.error('Could not prepare the report card for printing');
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
    const win = iframe.contentWindow!;
    const print = async () => {
      try {
        await waitForPrintResources(win.document);
        fitReportCardsToA4(win.document);
        win.focus();
        win.print();
      } catch (error) {
        console.error('Report card print preparation failed:', error);
        toast.error('Could not prepare the report card for A4 printing');
      } finally {
        window.setTimeout(() => iframe.remove(), 500);
      }
    };
    if (win.document.readyState === 'complete') void print();
    else iframe.onload = () => void print();
  };

  const printModal = () => {
    if (templatePreviewLoading) return;
    const yearName = academicYears.find(y => y.id === selectedAcademicYearId)?.name || '';
    // Print the exact bound class-assigned or school-default template HTML.
    if (templateHtml) {
      printViaIframe(templateHtml);
      return;
    }
    const printContent = document.getElementById('result-card-print');
    if (!printContent) return;
    printViaIframe(`
        <!doctype html><html><head><title>Result Card - ${selectedCard?.studentName}</title>
        <style>
          body { font-family: Arial, sans-serif; }
          .legacy-result-card { width: 100%; padding: 20px; }
          table { width: 100%; border-collapse: collapse; margin-top: 20px; }
          th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
          th { background-color: #f2f2f2; }
          .header { text-align: center; margin-bottom: 20px; }
          .total-row { font-weight: bold; background-color: #f9f9f9; }
        </style>
        </head><body><main class="legacy-result-card">${printContent.innerHTML.replace('—', `${yearName} | Term: ${selectedTerm}`)}</main></body></html>
      `);
  };

  if (classes.length === 0 && !loading) return <div className="p-8">Loading...</div>;

  return (
    <div className={`min-h-screen px-4 sm:px-6 lg:px-8 py-8 ${theme === 'dark' ? 'bg-[#0B1120]' : 'bg-gradient-to-br from-blue-50 via-white to-blue-50'}`}>
      {theme === 'dark' && (
        <div className="fixed inset-0 z-0 opacity-20" style={{ backgroundImage: 'linear-gradient(rgba(59,130,246,0.1) 1px,transparent 1px),linear-gradient(90deg,rgba(59,130,246,0.1) 1px,transparent 1px)', backgroundSize: '60px 60px' }} />
      )}
      <div className="relative z-10 max-w-7xl mx-auto">
        <div className="sm:flex sm:items-center sm:justify-between mb-8">
          <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'bg-gradient-to-r from-blue-400 to-indigo-300 bg-clip-text text-transparent' : 'bg-gradient-to-r from-blue-600 to-indigo-700 bg-clip-text text-transparent'}`}>
            Student Result Cards
          </h2>
          <div className="mt-4 sm:mt-0 grid grid-cols-1 sm:grid-cols-2 gap-2 sm:flex sm:gap-3">
            <button onClick={() => window.open('/admin/report-designer', '_self')}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-gradient-to-r from-violet-500 to-fuchsia-600 text-white text-sm shadow-lg">
              <SparklesIcon className="h-4 w-4 mr-2" /> Report Designer
            </button>
            <button onClick={downloadAllCards} disabled={resultCards.length === 0 || loading || downloadingAll}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-gradient-to-r from-emerald-500 to-green-600 text-white text-sm shadow-lg disabled:opacity-50">
              {downloadingAll ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" /> : <DocumentArrowDownIcon className="h-4 w-4 mr-2" />}
              {downloadingAll ? 'Downloading...' : 'Download All (Excel)'}
            </button>
            <button onClick={printAllCards} disabled={resultCards.length === 0 || loading || printingAll}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-gradient-to-r from-purple-500 to-indigo-600 text-white text-sm shadow-lg disabled:opacity-50">
              {printingAll ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" /> : <PrinterIcon className="h-4 w-4 mr-2" />}
              {printingAll ? 'Preparing...' : 'Print All Cards'}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-2 gap-3 sm:gap-6 sm:grid-cols-4 mb-6 sm:mb-8">
          <div>
            <label className={`block text-sm font-medium ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Class</label>
            <select value={selectedClassId} onChange={e => {
              armFetchRequestRef.current += 1;
              studentsFetchRequestRef.current += 1;
              subjectsFetchRequestRef.current += 1;
              armDataRequestRef.current += 1;
              resultFetchRequestRef.current += 1;
              setSelectedClassId(e.target.value);
              setSelectedArmId('');
              setArms([]);
              setStudents([]);
              setSubjects([]);
              setResultCards([]);
              setArmDataLoading(false);
              setLoading(false);
            }}
              className={`mt-1 w-full rounded-xl border-0 px-4 py-3 text-sm shadow-lg focus:ring-2 focus:ring-blue-500 ${theme === 'dark' ? 'bg-gray-800 text-white border border-white/10' : 'bg-white/40 text-gray-900 border border-white/20'}`}>
              {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={`block text-sm font-medium ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Arm</label>
            <select value={selectedArmId} onChange={e => {
              studentsFetchRequestRef.current += 1;
              subjectsFetchRequestRef.current += 1;
              armDataRequestRef.current += 1;
              resultFetchRequestRef.current += 1;
              setSelectedArmId(e.target.value);
              setStudents([]);
              setSubjects([]);
              setResultCards([]);
            }} disabled={!selectedClassId}
              className={`mt-1 w-full rounded-xl border-0 px-4 py-3 text-sm shadow-lg focus:ring-2 focus:ring-blue-500 disabled:opacity-50 ${theme === 'dark' ? 'bg-gray-800 text-white border border-white/10' : 'bg-white/40 text-gray-900 border border-white/20'}`}>
              <option value="">Select arm</option>
              {arms.map(a => <option key={a.id} value={a.id}>{formatArm(a)}</option>)}
            </select>
          </div>
          <div>
            <label className={`block text-sm font-medium ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Academic Year</label>
            <select value={selectedAcademicYearId} onChange={e => {
              resultFetchRequestRef.current += 1;
              setSelectedAcademicYearId(e.target.value);
              setResultCards([]);
            }}
              className={`mt-1 w-full rounded-xl border-0 px-4 py-3 text-sm shadow-lg focus:ring-2 focus:ring-blue-500 ${theme === 'dark' ? 'bg-gray-800 text-white border border-white/10' : 'bg-white/40 text-gray-900 border border-white/20'}`}>
              <option value="">Select year</option>
              {academicYears.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select>
          </div>
          <div>
            <label className={`block text-sm font-medium ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Term</label>
            <select value={selectedTerm} onChange={e => {
              resultFetchRequestRef.current += 1;
              setSelectedTerm(e.target.value);
              setResultCards([]);
            }}
              className={`mt-1 w-full rounded-xl border-0 px-4 py-3 text-sm shadow-lg focus:ring-2 focus:ring-blue-500 ${theme === 'dark' ? 'bg-gray-800 text-white border border-white/10' : 'bg-white/40 text-gray-900 border border-white/20'}`}>
              {TERMS.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>

        {loading ? (
          <div className={`text-center py-12 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-600'}`}>Loading result cards...</div>
        ) : resultCards.length === 0 ? (
          <div className={`text-center py-12 rounded-2xl ${theme === 'dark' ? 'bg-white/5' : 'bg-white/30'} backdrop-blur-md`}>
            <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>No results found for the selected arm, academic year, and term.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {resultCards.map(card => (
              <motion.div key={card.studentId} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
                className={`group relative overflow-hidden rounded-2xl p-6 shadow-xl transition-all duration-300 ${theme === 'dark' ? 'bg-white/5 backdrop-blur-xl border border-white/10' : 'bg-white/30 backdrop-blur-md border border-white/20'}`}>
                <div className="relative z-10">
                  <div className="flex justify-between items-start">
                    <div>
                      <h3 className={`text-lg font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{card.studentName}</h3>
                      <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>Adm: {card.admissionNumber || '—'}</p>
                    </div>
                    <div className={`px-2 py-1 rounded-full text-xs font-bold ${
                      card.overallGrade === 'A' ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300' :
                      card.overallGrade === 'B' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300' :
                      card.overallGrade === 'C' ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300' :
                      card.overallGrade === 'D' ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300' :
                      'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300'
                    }`}>{card.overallGrade}</div>
                  </div>
                  <div className="mt-4 space-y-1">
                    <p className={`text-sm ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Total Score: <span className="font-bold">{card.totalScore}</span></p>
                    <p className={`text-sm ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Average: <span className="font-bold">{card.average.toFixed(2)}%</span></p>
                    <p className={`text-sm ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Subjects: {card.subjects.length}</p>
                  </div>
                  <div className="mt-4 flex space-x-3">
                    <button onClick={() => openModal(card)} className={`inline-flex items-center px-3 py-1.5 rounded-lg text-sm transition-colors ${theme === 'dark' ? 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30' : 'bg-blue-100 text-blue-700 hover:bg-blue-200'}`}>
                      <EyeIcon className="h-4 w-4 mr-1" /> View Card
                    </button>
                    <button onClick={() => downloadSingleCard(card)} disabled={downloadingSingle === card.studentId}
                      className={`inline-flex items-center px-3 py-1.5 rounded-lg text-sm transition-colors disabled:opacity-50 ${theme === 'dark' ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30' : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'}`}>
                      {downloadingSingle === card.studentId ? <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-1" /> : <DocumentArrowDownIcon className="h-4 w-4 mr-1" />}
                      {downloadingSingle === card.studentId ? '...' : 'Download'}
                    </button>
                  </div>
                </div>
                <div className={`absolute -top-6 -right-6 w-24 h-24 rounded-full blur-2xl transition-all group-hover:scale-110 ${theme === 'dark' ? 'bg-blue-500/20 group-hover:bg-blue-500/30' : 'bg-blue-200/30 group-hover:bg-blue-300/40'}`} />
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Modal */}
      <AnimatePresence>
        {showModal && selectedCard && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowModal(false)} className="fixed inset-0 bg-black/50 backdrop-blur-sm z-40" />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'tween', duration: 0.25 }}
              className={`fixed inset-0 z-50 flex h-screen w-screen flex-col overflow-hidden ${theme === 'dark' ? 'bg-gray-900' : 'bg-white'}`}
            >
                <div className="flex shrink-0 justify-between items-center p-6 border-b border-gray-200 dark:border-gray-700">
                  <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>Result Card - {selectedCard.studentName}</h3>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setShowDetailsEditor((show) => !show)}
                      className={`rounded-lg px-3 py-2 text-sm ${theme === 'dark' ? 'bg-violet-500/20 text-violet-300 hover:bg-violet-500/30' : 'bg-violet-100 text-violet-700 hover:bg-violet-200'}`}
                    >
                      {showDetailsEditor ? 'Hide student details' : 'Edit student details'}
                    </button>
                    <button onClick={printModal} disabled={templatePreviewLoading} className={`p-2 rounded-lg transition-colors disabled:opacity-50 ${theme === 'dark' ? 'text-gray-400 hover:text-white hover:bg-white/10' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'}`} title="Print"><PrinterIcon className="h-5 w-5" /></button>
                    <button onClick={() => setShowModal(false)} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'text-gray-400 hover:text-white hover:bg-white/10' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'}`}><XMarkIcon className="h-5 w-5" /></button>
                  </div>
                </div>
                {assignedTemplate && (
                  <div className="px-6 pb-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                      Template: {assignedTemplate.name} (v{assignedTemplate.version})
                    </span>
                  </div>
                )}
                {showDetailsEditor && (
                  <section className={`shrink-0 border-b px-6 py-4 ${theme === 'dark' ? 'border-gray-700 bg-gray-800/60' : 'border-gray-200 bg-gray-50'}`}>
                    <p className={`mb-3 text-xs ${theme === 'dark' ? 'text-gray-300' : 'text-gray-600'}`}>
                      These details apply only to {selectedCard.studentName} for {selectedTerm}. Leave a remark blank to use the template default or an automatic performance-based comment; the form teacher is filled from the assigned class teacher when available.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {([
                        ['formTeacherName', 'Form Teacher'],
                        ['teacherRemark', "Form Teacher's Remarks"],
                        ['principalName', 'Principal'],
                        ['principalRemark', "Principal's Remarks"],
                        ['principalSignature', "Principal's Signature"],
                        ['nextTermBegins', 'Next Term Begins'],
                      ] as const).map(([field, label]) => (
                        <label key={field} className={`block text-xs font-semibold ${theme === 'dark' ? 'text-gray-200' : 'text-gray-700'}`}>
                          {label}
                          {field === 'teacherRemark' || field === 'principalRemark' ? (
                            <textarea
                              rows={2}
                              value={reportCardDetails[field]}
                              onChange={(event) => setReportCardDetails((current) => ({ ...current, [field]: event.target.value }))}
                              className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal ${theme === 'dark' ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-900'}`}
                            />
                          ) : (
                            <input
                              value={reportCardDetails[field]}
                              onChange={(event) => setReportCardDetails((current) => ({ ...current, [field]: event.target.value }))}
                              className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal ${theme === 'dark' ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-900'}`}
                            />
                          )}
                        </label>
                      ))}
                    </div>
                    <div className="mt-3 flex justify-end">
                      <button
                        onClick={saveReportCardDetails}
                        disabled={savingDetails || templatePreviewLoading}
                        className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
                      >
                        {savingDetails ? 'Saving…' : 'Save student details'}
                      </button>
                    </div>
                  </section>
                )}
                {templatePreviewLoading ? (
                  <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-gray-500">
                    Loading report-card template...
                  </div>
                ) : templateHtml ? (
                  <div className="min-h-0 flex-1 overflow-y-auto bg-white">
                    <iframe
                      title="Report card preview"
                      srcDoc={templateHtml}
                      className="h-full min-h-[70vh] w-full border-0"
                    />
                  </div>
                ) : (
                <div className="min-h-0 flex-1 overflow-y-auto p-6" id="result-card-print">
                  <div className="text-center mb-6">
                    <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedCard.studentName}</h2>
                    <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                      Admission No: {selectedCard.admissionNumber || '—'} | Session: {academicYears.find(y => y.id === selectedAcademicYearId)?.name || ''} | Term: {selectedTerm}
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead className={`border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
                        <tr><th className={`text-left py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Subject</th><th className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>1CA</th><th className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>2CA</th><th className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>3CA</th><th className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>CA Total</th><th className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Exam</th><th className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Total</th><th className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>Grade</th></tr>
                      </thead>
                      <tbody>
                        {selectedCard.subjects.map(sub => (
                          <tr key={sub.subjectId} className="border-b border-gray-100 dark:border-gray-800">
                            <td className={`py-2 px-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{sub.subjectName}</td>
                            <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>{sub.ca1}</td>
                            <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>{sub.ca2}</td>
                            <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>{sub.ca3}</td>
                            <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>{sub.ca}</td>
                            <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>{sub.exam}</td>
                            <td className={`text-center py-2 px-2 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{sub.total}</td>
                            <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>{sub.grade}</td>
                          </tr>
                        ))}
                        <tr className={`font-bold ${theme === 'dark' ? 'bg-gray-800' : 'bg-gray-100'}`}>
                          <td className={`py-2 px-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>TOTAL / AVERAGE</td>
                          <td className="text-center py-2 px-2"></td><td className="text-center py-2 px-2"></td>
                          <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedCard.totalScore}</td>
                          <td className={`text-center py-2 px-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedCard.average.toFixed(2)}% ({selectedCard.overallGrade})</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
                )}
                <div className="flex shrink-0 justify-end gap-3 p-6 border-t border-gray-200 dark:border-gray-700">
                  <button onClick={() => setShowModal(false)} className={`px-4 py-2 rounded-lg ${theme === 'dark' ? 'bg-gray-700 text-gray-200' : 'bg-gray-200 text-gray-700'}`}>Close</button>
                  {selectedCard && token && (
                    <button onClick={async () => {
                      setDownloadingSingle(selectedCard.studentId);
                      try {
                        const res = await api.post(`/report-cards/student/${selectedCard.studentId}/generate`, {
                          academicSessionId: selectedAcademicYearId,
                          term: selectedTerm,
                        }, token);
                        if (!res.ok) throw new Error(await res.text());
                        const { fileUrl } = await res.json();
                        window.open(`${fileUrl.startsWith('http') ? fileUrl : API_BASE_URL + fileUrl}`, '_blank');
                        toast.success('PDF report card generated');
                      } catch (err: any) {
                        toast.error(err.message || 'PDF generation failed');
                      } finally {
                        setDownloadingSingle(null);
                      }
                    }} disabled={downloadingSingle === selectedCard.studentId}
                      className="px-4 py-2 bg-gradient-to-r from-rose-500 to-red-600 text-white rounded-lg hover:from-rose-600 hover:to-red-700 disabled:opacity-50 inline-flex items-center gap-1.5">
                      {downloadingSingle === selectedCard.studentId ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <PrinterIcon className="h-4 w-4" />}
                      Download PDF
                    </button>
                  )}
                  <button onClick={() => { downloadSingleCard(selectedCard); setShowModal(false); }} className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700">Download Excel</button>
                </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}