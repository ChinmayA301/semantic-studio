import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
const Workspace = lazy(() => import('./workspace/Workspace'));
const StandaloneApp = lazy(() => import('./workspace/WorkflowApp'));
const CompilerLab = lazy(() => import('./App'));
const legacy = ['/editor', '/results'].includes(location.pathname);
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={<p style={{ padding: 24 }}>Opening Semantic Studio…</p>}>
      {location.pathname.startsWith('/app/') ? (
        <StandaloneApp />
      ) : legacy ? (
        <CompilerLab />
      ) : (
        <Workspace />
      )}
    </Suspense>
  </React.StrictMode>,
);
