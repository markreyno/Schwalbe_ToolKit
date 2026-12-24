import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BrowserRouter, Link, Outlet, Route, Routes } from 'react-router-dom';
import { api } from './api';
import { Shell } from './components/Shell';
import { AdminPage } from './pages/AdminPage';
import { LoginPage } from './pages/LoginPage';
import { ToolRequestPage } from '../../shared/ToolRequestPage';
import { requestMailto } from '../../shared/toolRequest';
import { ToolHub } from './pages/ToolHub';
import { ToolPage } from './pages/ToolPage';
import type { SessionProfile } from './types';

function RequireSession() {
  const queryClient = useQueryClient();
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  if (session.isPending) return <p className="status-line login-status" role="status">Checking sign-in…</p>;
  if (!session.data) return <LoginPage onSignedIn={() => { void queryClient.invalidateQueries({ queryKey: ['session'] }); }} />;
  return <Outlet />;
}

function Missing() {
  return (
    <>
      <h1>Tool not found</h1>
      <Link to="/">Return to the tool hub</Link>
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<RequireSession />}>
          <Route element={<Shell />}>
            <Route index element={<ToolHub />} />
            <Route path="request-tool" element={<ToolRequestPage
              back={<Link className="back-link" to="/">← All tools</Link>}
              openDraft={async (subject, body) => { window.location.href = requestMailto(subject, body); }}
            />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="tools/:id" element={<ToolPage />} />
            <Route path="*" element={<Missing />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
