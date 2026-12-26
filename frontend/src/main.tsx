import "@fontsource/onest/400.css";
import "@fontsource/onest/500.css";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { Layout } from "@/components/Layout";
import { ErrorNote, Skeleton } from "@/components/ui";
import { api, ApiError, type User } from "@/lib/api";
import { Dashboard } from "@/pages/Dashboard";
import { Notifications } from "@/pages/Notifications";
import { setupApp } from "@/lib/push";
import { Manage } from "@/pages/Manage";
import { Allotment } from "@/pages/Allotment";
import { Attendance } from "@/pages/Attendance";
import { CalendarPage } from "@/pages/Calendar";
import { Payments } from "@/pages/Payments";
import { Worksheet } from "@/pages/Worksheet";
import { Login } from "@/pages/Login";
import { TaskDetail } from "@/pages/TaskDetail";
import { Tasks } from "@/pages/Tasks";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });

function App() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<User>("/auth/me"), staleTime: Infinity });
  if (me.isPending) return <div className="p-8"><Skeleton className="h-64" /></div>;
  if (me.isError && !(me.error instanceof ApiError && me.error.status === 401))
    return <div className="p-8"><ErrorNote error={me.error} retry={me.refetch} /></div>;
  const user = me.data;
  if (!user) return <Login />;
  return (
    <Layout user={user}>
      <Routes>
        <Route path="/" element={<Dashboard user={user} />} />
        <Route path="/allotment" element={<Allotment user={user} />} />
        <Route path="/attendance" element={<Attendance user={user} />} />
        <Route path="/worksheet" element={<Worksheet user={user} />} />
        <Route path="/payments" element={<Payments user={user} />} />
        <Route path="/calendar" element={<CalendarPage user={user} />} />
        <Route path="/notifications" element={<Notifications user={user} />} />
        <Route path="/tasks" element={<Tasks user={user} />} />
        <Route path="/tasks/:id" element={<TaskDetail user={user} />} />
        {user.role === "admin" && <Route path="/manage" element={<Manage />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

setupApp();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <App />
        <Toaster theme="dark" position="top-center" offset={{ top: 110 }} mobileOffset={{ top: 110 }} richColors />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
