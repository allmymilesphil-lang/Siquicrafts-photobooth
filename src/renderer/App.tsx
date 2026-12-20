import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './design-system/components';
import { AdminGate } from './admin/AdminGate';
import { KioskApp } from './kiosk/KioskApp';

/** Two separate experiences share one bundle: the admin dashboard and the customer kiosk (#/kiosk). */
export function App() {
  return (
    <ToastProvider>
      <HashRouter>
        <Routes>
          <Route path="/kiosk/*" element={<KioskApp />} />
          <Route path="/*" element={<AdminGate />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
    </ToastProvider>
  );
}
