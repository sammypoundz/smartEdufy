import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import TeacherDashboard from './pages/teacher/Dashboard';
import TeacherSubjects from './pages/teacher/Subjects';
import TeacherRegister from './pages/auth/TeacherRegister';
import SchoolRegister from './pages/auth/SchoolRegister';
import TeacherProfileSetup from './pages/teacher/ProfileSetup';
import ForgotPassword from './pages/auth/ForgotPassword';
import ProtectedRoute from './components/ProtectedRoute';
import OfflineIndicator from './components/OfflineIndicator';
import { useAuth } from './contexts/AuthContext';
import { AcademicSessionProvider } from './contexts/AcademicSessionContext';

import AdminLayout from './layouts/AdminLayout';
import AdminOverview from './pages/admin/Overview';
import AdminUsers from './pages/admin/Users';
import AdminClasses from './pages/admin/Classes';
import AdminAcademic from './pages/admin/Academic';
import AdminResults from './pages/admin/Results';
import AdminEpins from './pages/admin/Epins';
import AdminReports from './pages/admin/Reports';
import AdminReportDesigner from './pages/admin/ReportDesigner';
import AdminSettings from './pages/admin/Settings';
import SchoolOnboarding from './pages/admin/SchoolOnboarding';
import AdminSubscriptionPage from './pages/admin/SubscriptionPage';
import AdminParent from './pages/admin/Parent';
import ParentLayout from './layouts/ParentLayout';
import ParentOverview from './pages/parent/Overview';
import ParentChildren from './pages/parent/Children';
import ParentChildDetail from './pages/parent/ChildDetail';
import ParentFees from './pages/parent/Fees';
import ParentMessages from './pages/parent/Messages';
import ParentMore from './pages/parent/More';
import ParentProfile from './pages/parent/Profile';
import AdminFees from './pages/admin/Fees';
import AdminBroadsheet from './pages/admin/Broadsheet';
import AdminCBT from './pages/admin/CBT';
import AdminLessonPlan from './pages/admin/LessonPlan';
import AdminMessaging from './pages/admin/Messaging';
import AdminTimetable from './pages/admin/Timetable';
import TimetableWorkflow from './pages/timetable/TimetableWorkflow';
import AdminAssessmentFormat from './pages/admin/AssessmentFormat';
import AdminExpenses from './pages/admin/Expenses';
import AdminInventory from './pages/admin/Inventory';
import AdminLibrary from './pages/admin/Library';
import AdminPayroll from './pages/admin/Payroll';
import AdminHelp from './pages/admin/Help';
import AdminStaff from './pages/admin/Staff';
import AdminTeachers from './pages/admin/Teachers';
import TeacherProfile from './pages/admin/TeacherProfile';
import Notifications from './pages/admin/Notifications';
import Profile from './pages/admin/Profile';
import OpenClass from './pages/admin/OpenClass';
import OpenArm from './pages/admin/OpenArm';
import StudentBio from './pages/admin/StudentBio';
import SubjectPage from './pages/admin/SubjectPage';
import SkillPage from './pages/admin/SkillPage';
import Students from './pages/admin/Students';
import AdminSubjects from './pages/admin/AdminSubjects';
import AdminRoles from './pages/admin/Roles';
import AuditLogPage from './pages/admin/AuditLog';
import ActivityPage from './pages/admin/Activity';
import TeacherQuestions from './pages/teacher/Questions';
import QuestionReviewPage from './pages/admin/QuestionReview';
import EdufyAI, { EdufyProvider } from './edufy/EdufyAI';
import OfflineManager from './pages/admin/OfflineManager';
import Landing from './landing/Landing';

// Super Admin console (separate auth realm + layout)
import { PlatformAuthProvider, usePlatformAuth } from './contexts/PlatformAuthContext';
import SuperAdminLayout from './layouts/SuperAdminLayout';
import PlatformLogin from './pages/platform/Login';
import PlatformOverview from './pages/platform/Overview';
import SchoolsPage from './pages/platform/Schools';
import PlatformOnboarding from './pages/platform/Onboarding';
import AiSubjectAssignmentPage from './pages/platform/AiSubjectAssignment';
import ScoresheetImporterPage from './pages/platform/scoresheetImporter/ScoresheetImporterPage';
import TrafficPage from './pages/platform/Traffic';
import {
  PeoplePage, SubscriptionsPage, RevenuePage, FeeAnalyticsPage,
  WalletsPage, AiUsagePage, ForecastPage, SystemHealthPage,
  NotificationsPage, AuditLogsPage,
} from './pages/platform/Modules';

// Teacher layout
import TeacherLayout from './layouts/TeacherLayout';

// Accountant portal (bank-style)
import AccountantLayout from './layouts/AccountantLayout';
import AccountantDashboard from './pages/accountant/Dashboard';

// Student test portal (public)
import TestPortal from './pages/student/TestPortal';
import PaymentCallback from './pages/PaymentCallback';

// Placeholder pages for other roles
const StudentDashboard = () => <div>Student Dashboard</div>;

// Guard for the Super Admin console — separate auth realm from the school
// app. Requires a valid platform user; otherwise bounces to the platform
// login page.
function PlatformGuard() {
  const { user, loading } = usePlatformAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600" />
      </div>
    );
  }
  if (!user) return <Navigate to="/platform/login" replace />;
  return <SuperAdminLayout />;
}

// Role‑based redirect: send staff users with any administrative privilege
// to the admin area; others by primary role.
const RoleBasedRedirect = () => {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  const roles = [...(user.roles || []), user.role].filter(Boolean);
  if (roles.includes('ADMIN') || roles.includes('PRINCIPAL')) return <Navigate to="/admin" replace />;
  // Any staff role (custom or system) goes to the teacher workspace, which
  // shows only the pages their privileges unlock.
  const isParent = roles.includes('PARENT');
  const isStudent = roles.includes('STUDENT');
  // Accountants land on their dedicated accounts (bank) portal — other staff
  // roles they may hold still grant access via privileges on each page.
  if (roles.includes('ACCOUNTANT') && !roles.includes('ADMIN') && !roles.includes('PRINCIPAL'))
    return <Navigate to="/accountant" replace />;
  if (isParent && roles.length === 1) return <Navigate to="/parent" replace />;
  if (isStudent && roles.length === 1) return <Navigate to="/student" replace />;
  return <Navigate to="/teacher" replace />;
};

function App() {
  return (
    <BrowserRouter>
      {/* Edufy provider wraps the whole app so any page (e.g. Results) can
          open the agent panel via useEdufy(). */}
      <EdufyProvider>
      {/* Global offline banner — shown whenever the app has no internet */}
      <OfflineIndicator />
      {/* Edufy AI floating assistant — available on all pages */}
      <EdufyAI />
      {/* Toaster is now outside the Routes so it's always available */}
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#363636',
            color: '#fff',
          },
        }}
      />

      <Routes>
        {/* ====== SUPER ADMIN CONSOLE (separate auth realm) ====== */}
        <Route path="/platform/login" element={
          <PlatformAuthProvider><PlatformLogin /></PlatformAuthProvider>
        } />

        {/* Public routes – no layout */}
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ForgotPassword />} />
        <Route path="/register/teacher" element={<TeacherRegister />} />
        <Route path="/register/school" element={<SchoolRegister />} />
        <Route element={<ProtectedRoute />}><Route path="/teacher/profile-setup" element={<TeacherProfileSetup />} /></Route>
        <Route path="/student/test" element={<TestPortal />} />
<Route path="/payment/callback" element={<PaymentCallback />} />

        {/* ====== PUBLIC LANDING PAGE (marketing site) ====== */}
        <Route path="/" element={<Landing />} />
        {/* Role-aware entry point: sends logged-in users to the workspace
            matching their role (admin/teacher/accountant/parent/student). */}
        <Route path="/dashboard" element={<RoleBasedRedirect />} />
        <Route path="/home" element={<Landing />} />
        <Route path="/login" element={<Landing initialPage="signin" />} />
        <Route path="/signin" element={<Landing initialPage="signin" />} />
        <Route path="/signup" element={<Landing initialPage="signin-signup" />} />

        {/* ====== ADMIN ROUTES — open to any user with a matching
             privilege (ADMIN/PRINCIPAL implicitly hold all) ====== */}
        <Route element={<ProtectedRoute />}>
          {/* Fullscreen self-onboarding wizard — outside the admin chrome so
              it fills the whole viewport with no sidebar or top bar. */}
          <Route
            path="/admin/onboarding"
            element={
              <AcademicSessionProvider>
                <SchoolOnboarding />
              </AcademicSessionProvider>
            }
          />
          <Route
            path="/admin/*"
            element={
              <AcademicSessionProvider>
                <AdminLayout />
              </AcademicSessionProvider>
            }
          >
            <Route index element={<AdminOverview />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="roles" element={<AdminRoles />} />
            <Route path="classes" element={<AdminClasses />} />
            <Route path="class/:id" element={<OpenClass />} />
            <Route path="class/:classId/arm/:armId" element={<OpenArm />} />
            <Route path="academic" element={<AdminAcademic />} />
            <Route path="results" element={<AdminResults />} />
            <Route path="epins" element={<AdminEpins />} />
            <Route path="reports" element={<AdminReports />} />
            <Route path="report-designer" element={<AdminReportDesigner />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="subscription" element={<AdminSubscriptionPage />} />
            <Route path="student/:id" element={<StudentBio />} />
            <Route path="subject/:id" element={<SubjectPage />} />
            <Route path="skill/:id" element={<SkillPage />} />
            <Route path="students" element={<Students />} />
            <Route path="subjects" element={<AdminSubjects />} />
            <Route path="teachers" element={<AdminTeachers />} />
            <Route path="teacher/:id" element={<TeacherProfile />} />
            <Route path="parent" element={<AdminParent />} />
            <Route path="fees" element={<AdminFees />} />
            <Route path="broadsheet" element={<AdminBroadsheet />} />
            <Route path="cbt" element={<AdminCBT />} />
            <Route path="lesson-plan" element={<AdminLessonPlan />} />
            <Route path="messaging" element={<AdminMessaging />} />
            <Route path="staff" element={<AdminStaff />} />
            <Route path="timetable" element={<AdminTimetable />} />
            <Route path="timetable-workflow" element={<TimetableWorkflow />} />
            <Route path="broadsheet" element={<AdminBroadsheet />} />
            <Route path="cbt" element={<AdminCBT />} />
            <Route path="assessment-format" element={<AdminAssessmentFormat />} />
            <Route path="expenses" element={<AdminExpenses />} />
            <Route path="inventory" element={<AdminInventory />} />
            <Route path="library" element={<AdminLibrary />} />
            <Route path="payroll" element={<AdminPayroll />} />
            <Route path="help" element={<AdminHelp />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="offline" element={<OfflineManager />} />
            <Route path="profile" element={<Profile />} />
            <Route path="audit-logs" element={<AuditLogPage />} />
            <Route path="activity" element={<ActivityPage />} />
            <Route path="question-review" element={<QuestionReviewPage />} />
          </Route>
        </Route>

        {/* ====== SUPER ADMIN ROUTES ====== */}
        <Route path="/platform" element={
          <PlatformAuthProvider>
            <PlatformGuard />
          </PlatformAuthProvider>
        }>
          <Route index element={<PlatformOverview />} />
          <Route path="dashboard" element={<PlatformOverview />} />
          <Route path="schools" element={<SchoolsPage />} />
          <Route path="scoresheet-importer" element={<ScoresheetImporterPage />} />
          <Route path="ai-subjects" element={<AiSubjectAssignmentPage />} />
          <Route path="onboarding" element={<PlatformOnboarding />} />
          <Route path="people" element={<PeoplePage />} />
          <Route path="traffic" element={<TrafficPage />} />
          <Route path="subscriptions" element={<SubscriptionsPage />} />
          <Route path="revenue" element={<RevenuePage />} />
          <Route path="fees" element={<FeeAnalyticsPage />} />
          <Route path="wallets" element={<WalletsPage />} />
          <Route path="ai-usage" element={<AiUsagePage />} />
          <Route path="forecast" element={<ForecastPage />} />
          <Route path="system-health" element={<SystemHealthPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="audit-logs" element={<AuditLogsPage />} />
        </Route>

        {/* ====== TEACHER ROUTES — same privilege-based access ====== */}
        <Route element={<ProtectedRoute />}>
          <Route path="/teacher/*" element={
            <AcademicSessionProvider>
              <TeacherLayout />
            </AcademicSessionProvider>
          }>
            {/* Dashboard routes */}
            <Route index element={<TeacherDashboard />} />
            <Route path="dashboard" element={<TeacherDashboard />} />

            {/* Academic routes – same Classes page as admin, but teachers
                only see and manage classes assigned to them */}
            <Route path="classes" element={<AdminClasses />} />
            <Route path="class/:classId/arm/:armId" element={<OpenArm />} />
            <Route path="subjects" element={<TeacherSubjects />} />
            <Route path="subject/:id" element={<SubjectPage />} />
            <Route path="students" element={<Students />} />
            <Route path="results" element={<AdminResults />} />
            <Route path="reports" element={<AdminReports />} />
            <Route path="assessment-format" element={<AdminAssessmentFormat />} />
            <Route path="lesson-plan" element={<AdminLessonPlan />} />
            <Route path="timetable" element={<AdminTimetable />} />
            <Route path="timetable-workflow" element={<TimetableWorkflow />} />
            <Route path="broadsheet" element={<AdminBroadsheet />} />
            <Route path="cbt" element={<AdminCBT />} />

            {/* System routes */}
            <Route path="questions" element={<TeacherQuestions />} />
            <Route path="help" element={<AdminHelp />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="offline" element={<OfflineManager />} />
            <Route path="profile" element={<Profile />} />
            <Route path="subscription" element={<AdminSubscriptionPage />} />
          </Route>
        </Route>

        {/* ====== ACCOUNTANT ROUTES (bank-style portal) — pages gated by
             the accountant's privileges (default: fees, expenses, reports,
             payroll); admins can grant/restrict these per user ====== */}
        <Route element={<ProtectedRoute />}>
          <Route
            path="/accountant"
            element={
              <AcademicSessionProvider>
                <AccountantLayout />
              </AcademicSessionProvider>
            }
          >
            <Route index element={<AccountantDashboard />} />
            <Route path="dashboard" element={<AccountantDashboard />} />
            <Route path="fees" element={<AdminFees />} />
            <Route path="expenses" element={<AdminExpenses />} />
            <Route path="payroll" element={<AdminPayroll />} />
            {/* NOTE: no /accountant/reports route — Reports is not part of the
                accountant role. Admin-granted 'reports' opens /admin/reports. */}
            <Route path="help" element={<AdminHelp />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="profile" element={<Profile />} />
          </Route>
        </Route>

        {/* ====== PARENT ROUTES (mobile-app style) ====== */}
        <Route element={<ProtectedRoute allowedRoles={['parent']} />}>
          <Route path="/parent" element={<ParentLayout />}>
            <Route index element={<ParentOverview />} />
            <Route path="children" element={<ParentChildren />} />
            <Route path="children/:childId" element={<ParentChildDetail />} />
            <Route path="fees" element={<ParentFees />} />
            <Route path="messages" element={<ParentMessages />} />
            <Route path="more" element={<ParentMore />} />
            <Route path="profile" element={<ParentProfile />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="support" element={<AdminHelp />} />
          </Route>
        </Route>

        {/* ====== STUDENT ROUTES ====== */}
        <Route element={<ProtectedRoute allowedRoles={['student']} />}>
          <Route path="/student/*" element={<StudentDashboard />} />
        </Route>
      </Routes>
      </EdufyProvider>
    </BrowserRouter>
  );
}

export default App;