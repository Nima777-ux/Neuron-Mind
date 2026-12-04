import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

const isDesktopLocalBridge =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  Number(window.location.port) >= 41735 &&
  Number(window.location.port) <= 41750;

if (isDesktopLocalBridge || !import.meta.env.PROD) {
  // Desktop bridge and dev preview serve fresh routes directly; remove any stale SW cache
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        if (regs.length > 0 && 'caches' in window) {
          void caches
            .keys()
            .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
            .catch(() => undefined);
        }
        for (const reg of regs) {
          void reg.unregister();
        }
      })
      .catch(() => undefined);
  }
} else {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      void updateSW(true);
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      const checkUpdate = () => {
        if (navigator.onLine) {
          void registration.update().catch(() => undefined);
        }
      };
      window.addEventListener('online', checkUpdate);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          checkUpdate();
        }
      });
    },
  });
}

// Auto-recover if a cached index references a stale hashed chunk after deployment
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const reloadKey = 'nm_preload_reloaded_at';
  const last = Number(sessionStorage.getItem(reloadKey) || '0');
  if (Date.now() - last > 10_000) {
    sessionStorage.setItem(reloadKey, String(Date.now()));
    window.location.reload();
  }
});

createRoot(document.getElementById('root')!).render(<App />);
