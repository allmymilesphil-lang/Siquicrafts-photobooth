import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/dancing-script';
import '@fontsource/bebas-neue';
import './design-system/tokens.css';
import './design-system/components.css';
import './admin/admin.css';
import './kiosk/kiosk.css';
import './admin/templates/templates.css';
import './admin/devices/devices.css';
import './admin/sessions/sessions.css';
import './admin/production/production.css';
import './kiosk/session/session.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
