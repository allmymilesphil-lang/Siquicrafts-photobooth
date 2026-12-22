import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/dancing-script';
import '@fontsource/bebas-neue';
import { App } from './App';
import { accessToken } from './api';
import './app.css';

// The Photo Booth app is for signed-in SiquiCrafts customers only (Rica's decision 2026-12-21).
// Signed-out visitors go to the website's sign-in page, which sends them back here afterwards.
const root = document.getElementById('app')!;
root.innerHTML = '<p style="padding:40px 20px;text-align:center;font:600 16px system-ui,sans-serif;color:#555">Opening the Photo Booth…</p>';
void accessToken().then((token) => {
  if (!token) {
    (window.top ?? window).location.replace('account.html?next=booth');
    return;
  }
  root.innerHTML = '';
  createRoot(root).render(<App />);
});
