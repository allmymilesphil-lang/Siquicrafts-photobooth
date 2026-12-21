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
void accessToken().then((token) => {
  if (!token) {
    window.location.replace('account.html?next=booth');
    return;
  }
  createRoot(document.getElementById('app')!).render(<App />);
});
