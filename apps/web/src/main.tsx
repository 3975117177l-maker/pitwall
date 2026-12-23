import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import './styles/design-tokens.css';
import './styles/pitwall/base-shell.css';
import './styles/pitwall/timing-rival.css';
import './styles/pitwall/track-map.css';
import './styles/pitwall/strategy-suite.css';
import './styles/pitwall/dual-car-commands.css';
import './styles/pitwall/review-settlement.css';
import './styles/pitwall/mobile-dialogs.css';
import './styles/pitwall/fui-overlays.css';
import './styles/race-entry.css';
import './styles/responsive-devices.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
