import '@fontsource-variable/fraunces';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { registerPwa } from './lib/pwa';
import { CatalogProvider } from './state';

// A lazy screen whose file is gone (a new version went live under an open page): reload once to
// pick up the new files. The flag stops a reload loop if the file is truly missing.
window.addEventListener('vite:preloadError', () => {
  try {
    if (sessionStorage.getItem('preload-reloaded')) return;
    sessionStorage.setItem('preload-reloaded', '1');
  } catch {
    return;
  }
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CatalogProvider>
      <App />
    </CatalogProvider>
  </StrictMode>,
);

// After first paint: the app must be usable before (and without) the service worker.
void registerPwa();
