import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';
import './styles/global.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import { App } from './App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary scopeLabel="OBSERVATORY SHELL INTERRUPTED">
      <App />
    </ErrorBoundary>
  </StrictMode>
);
