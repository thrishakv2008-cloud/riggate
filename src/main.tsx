import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary, isViteHmrDisconnectError } from './components/ErrorBoundary.tsx';
import './index.css';

if (import.meta.hot) {
  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    if (isViteHmrDisconnectError(event.reason)) {
      event.preventDefault();
    }
  };

  const onWindowError = (event: ErrorEvent) => {
    if (isViteHmrDisconnectError(event.error ?? event.message, event.filename)) {
      event.preventDefault();
    }
  };

  window.addEventListener('unhandledrejection', onUnhandledRejection);
  window.addEventListener('error', onWindowError);

  import.meta.hot.dispose(() => {
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    window.removeEventListener('error', onWindowError);
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="RigGate">
    <App />
  </ErrorBoundary>
);
