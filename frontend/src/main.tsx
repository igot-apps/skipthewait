import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import './index.css';
import App from './App';
import { registerSW } from './lib/push';
import { initInstall } from './lib/install';

initInstall();

if (import.meta.env.PROD) void registerSW();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
      <Toaster position="top-center" toastOptions={{ duration: 3500, style: { fontSize: 14 } }} />
    </BrowserRouter>
  </StrictMode>,
);
