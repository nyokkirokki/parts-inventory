import { useEffect, useState } from "react";
import type { AccessRole } from "@shared/access";
import { AccessContext } from "./lib/access";
import { apiClient } from "./lib/api-client";
import { Loading } from "./components/ui/Loading";
import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./components/layout/AppLayout";
import { ScrollToTop } from "./components/ScrollToTop";
import { ExportPage } from "./routes/ExportPage";
import { ImportPage } from "./routes/ImportPage";
import { PartCreatePage } from "./routes/PartCreatePage";
import { PartDetailPage } from "./routes/PartDetailPage";
import { PartEditPage } from "./routes/PartEditPage";
import { PartsListPage } from "./routes/PartsListPage";
import { ProjectsListPage } from "./routes/ProjectsListPage";
import { ProjectDetailPage } from "./routes/ProjectDetailPage";
import { ProjectCreatePage } from "./routes/ProjectCreatePage";
import { ProjectEditPage } from "./routes/ProjectEditPage";
import { SettingsPage } from "./routes/SettingsPage";
import { CategoriesPage } from "./routes/CategoriesPage";
import { StatusesPage } from "./routes/StatusesPage";

import { FindPage } from "./routes/FindPage";
import { CategorySettingsPage } from "./routes/CategorySettingsPage";
import { AnalyticsPage } from "./routes/AnalyticsPage";
import { BugReportPage } from "./routes/BugReportPage";

export default function App() {
  const [role, setRole] = useState<AccessRole>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    apiClient.session().then(session => { if (active) setRole(session.role); })
      .catch(err => { if (active) setError(err instanceof Error ? err.message : "権限を取得できませんでした。"); });
    return () => { active = false; };
  }, []);
  if (error) return <p className="p-4" role="alert">{error}</p>;
  if (!role) return <Loading />;
  const denied = <p className="p-4" role="alert">この画面を開く権限がありません。</p>;
  return (
    <AccessContext.Provider value={role}>
      <AppLayout>
        <ScrollToTop />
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
      </AppLayout>
    </AccessContext.Provider>
  );
}
