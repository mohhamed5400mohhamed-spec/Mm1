import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import AdminApp from './AdminApp.tsx';
import { RootErrorBoundary } from './components/RootErrorBoundary';
import './index.css';

createRoot(document.getElementById('admin-root')!).render(
  <StrictMode>
    <RootErrorBoundary appName="لوحة التحكم">
      <AdminApp />
    </RootErrorBoundary>
  </StrictMode>
);
