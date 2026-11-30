import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { StoreProvider } from './state/store';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/app.css';
import './styles/field-planner.css';
import './styles/cold-front.css';
import './styles/sandbox.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <StoreProvider>
        <App />
      </StoreProvider>
    </ErrorBoundary>
  </StrictMode>,
);
