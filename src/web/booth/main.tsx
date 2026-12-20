import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/dancing-script';
import '@fontsource/bebas-neue';
import { App } from './App';
import './app.css';

createRoot(document.getElementById('app')!).render(<App />);
