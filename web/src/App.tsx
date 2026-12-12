import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell';
import { AdminPage } from './pages/AdminPage';
import { ToolHub } from './pages/ToolHub';
import { ToolPage } from './pages/ToolPage';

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
        <Route element={<Shell />}>
          <Route index element={<ToolHub />} />
          <Route path="admin" element={<AdminPage />} />
          <Route path="tools/:id" element={<ToolPage />} />
          <Route path="*" element={<Missing />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
