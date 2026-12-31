import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from '@/app';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SessionProvider } from '@/lib/session';
import './index.css';

// No StrictMode: it runs effects twice in development, and the API log would show calls twice.
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <TooltipProvider>
      <SessionProvider>
        <App />
        <Toaster position="top-center" />
      </SessionProvider>
    </TooltipProvider>
  </BrowserRouter>,
);
