import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { registerSW } from 'virtual:pwa-register';
import { initDesktopApiBaseUrl, isDesktopApp } from './lib/desktopClient.ts';
import App from './App.tsx';
import './index.css';

const desktopMode = isDesktopApp();
if (!desktopMode) {
  registerSW({ immediate: true });
}

const Router = desktopMode ? HashRouter : BrowserRouter;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
    },
  },
});

function mountApp() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Router>
          <App />
        </Router>
      </QueryClientProvider>
    </StrictMode>
  );
}

if (desktopMode) {
  initDesktopApiBaseUrl().finally(mountApp);
} else {
  mountApp();
}
