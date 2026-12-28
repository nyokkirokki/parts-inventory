import { lazy, Suspense } from "react";
import { Loading } from "./components/ui/Loading";
import { SessionGate } from "./components/SessionGate";
import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./components/layout/AppLayout";
import { ScrollToTop } from "./components/ScrollToTop";
import { PartDetailPage } from "./routes/PartDetailPage";
import { PartsListPage } from "./routes/PartsListPage";
import { FindPage } from "./routes/FindPage";

const ExportPage = lazy(() => import("./routes/ExportPage").then(m => ({ default: m.ExportPage })));
const ImportPage = lazy(() => import("./routes/ImportPage").then(m => ({ default: m.ImportPage })));
const PartCreatePage = lazy(() => import("./routes/PartCreatePage").then(m => ({ default: m.PartCreatePage })));
const PartEditPage = lazy(() => import("./routes/PartEditPage").then(m => ({ default: m.PartEditPage })));
const ProjectsListPage = lazy(() => import("./routes/ProjectsListPage").then(m => ({ default: m.ProjectsListPage })));
const ProjectDetailPage = lazy(() => import("./routes/ProjectDetailPage").then(m => ({ default: m.ProjectDetailPage })));
const ProjectCreatePage = lazy(() => import("./routes/ProjectCreatePage").then(m => ({ default: m.ProjectCreatePage })));
const ProjectEditPage = lazy(() => import("./routes/ProjectEditPage").then(m => ({ default: m.ProjectEditPage })));
const SettingsPage = lazy(() => import("./routes/SettingsPage").then(m => ({ default: m.SettingsPage })));
const CategoriesPage = lazy(() => import("./routes/CategoriesPage").then(m => ({ default: m.CategoriesPage })));
const StatusesPage = lazy(() => import("./routes/StatusesPage").then(m => ({ default: m.StatusesPage })));
const CategorySettingsPage = lazy(() => import("./routes/CategorySettingsPage").then(m => ({ default: m.CategorySettingsPage })));
const AnalyticsPage = lazy(() => import("./routes/AnalyticsPage").then(m => ({ default: m.AnalyticsPage })));
const BugReportPage = lazy(() => import("./routes/BugReportPage").then(m => ({ default: m.BugReportPage })));

export default function App() {
  const denied = <p className="p-4" role="alert">この画面を開く権限がありません。</p>;
  return (
    <SessionGate>{role => (
      <AppLayout>
        <ScrollToTop />
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Navigate to="/parts" replace />} />
            <Route path="/find" element={<FindPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/bug-report" element={role !== "viewer" ? <BugReportPage /> : denied} />
            <Route path="/parts" element={<PartsListPage />} />
            <Route path="/parts/new" element={role !== "viewer" ? <PartCreatePage /> : denied} />
            <Route path="/parts/:id" element={<PartDetailPage />} />
            <Route path="/parts/:id/edit" element={role !== "viewer" ? <PartEditPage /> : denied} />
            <Route path="/projects" element={<ProjectsListPage />} />
            <Route path="/projects/new" element={role !== "viewer" ? <ProjectCreatePage /> : denied} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/projects/:id/edit" element={role !== "viewer" ? <ProjectEditPage /> : denied} />
            <Route path="/categories" element={role === "admin" ? <CategoriesPage /> : denied} />
            <Route path="/categories/:id/settings" element={role === "admin" ? <CategorySettingsPage /> : denied} />
            <Route path="/tags" element={<Navigate to="/categories?tab=tags" replace />} />
            <Route path="/statuses" element={role === "admin" ? <StatusesPage /> : denied} />
            <Route path="/import" element={role === "admin" ? <ImportPage /> : denied} />
            <Route path="/export" element={role === "admin" ? <ExportPage /> : denied} />
            <Route path="/settings" element={role === "admin" ? <SettingsPage /> : denied} />
          </Routes>
        </Suspense>
      </AppLayout>
    )}</SessionGate>
  );
}
