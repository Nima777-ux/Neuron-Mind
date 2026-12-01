declare global {
  interface Window {
    __NEURON_DESKTOP_BRIDGE__?: boolean;
    __NEURON_REMOTE_APP_URL__?: string;
  }
}

const RAW_API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ?? '';

export const API_BASE_URL = RAW_API_BASE.replace(/\/+$/, '');

export const DEFAULT_SHARED_APP_URL =
  'https://ais-pre-3cysbecvm4thgw3c4bg56j-545566137884.europe-west2.run.app';

export function isRemoteApiConfigured(): boolean {
  return API_BASE_URL.length > 0;
}

export function isNativeShellOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol.toLowerCase();
  const host = window.location.hostname.toLowerCase();
  return (
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    proto === 'tauri:' ||
    proto === 'file:' ||
    host === 'tauri.localhost'
  );
}

export function getRemoteApiBaseUrl(): string {
  if (API_BASE_URL) return API_BASE_URL;
  if (typeof window === 'undefined') return '';

  const injected = window.__NEURON_REMOTE_APP_URL__?.trim().replace(/\/+$/, '');
  if (injected) {
    return injected;
  }

  try {
    const saved = window.localStorage.getItem('neuron_mind_api_base_url')?.trim().replace(/\/+$/, '');
    if (saved) return saved;
  } catch {
    // Ignore storage access errors
  }

  const currentOrigin = window.location.origin?.replace(/\/+$/, '');
  if (currentOrigin && currentOrigin !== DEFAULT_SHARED_APP_URL) {
    return DEFAULT_SHARED_APP_URL;
  }

  return '';
}

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (API_BASE_URL) {
    return `${API_BASE_URL}${normalizedPath}`;
  }
  if (isNativeShellOrigin()) {
    const remoteBase = getRemoteApiBaseUrl();
    if (remoteBase) {
      return `${remoteBase}${normalizedPath}`;
    }
  }
  return normalizedPath;
}
