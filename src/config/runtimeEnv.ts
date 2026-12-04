declare global {
  interface Window {
    __NEURON_DESKTOP_BRIDGE__?: boolean;
    __NEURON_REMOTE_APP_URL__?: string;
    __TAURI__?: unknown;
  }
}

export const DEFAULT_SHARED_APP_URL =
  'https://ais-pre-3cysbecvm4thgw3c4bg56j-545566137884.europe-west2.run.app';

export function normalizeBaseUrl(rawUrl: string | undefined | null): string {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === 'MY_APP_URL') return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export const API_BASE_URL = normalizeBaseUrl(
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL
);

export function isRemoteApiConfigured(): boolean {
  return API_BASE_URL.length > 0;
}

export function isNativeShellOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol.toLowerCase();
  const host = window.location.hostname.toLowerCase();
  const port = window.location.port;

  if (
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    proto === 'tauri:' ||
    proto === 'app:' ||
    proto === 'file:' ||
    host === 'tauri.localhost' ||
    host.endsWith('.tauri.localhost')
  ) {
    return true;
  }

  if (window.Capacitor?.isNativePlatform?.()) {
    return true;
  }

  const hasTauriBridge = Boolean(
    window.__TAURI_INTERNALS__ || window.__TAURI__
  );
  if (hasTauriBridge) {
    const isLocalExpressDev =
      (host === 'localhost' || host === '127.0.0.1') && port === '3000';
    if (!isLocalExpressDev) {
      return true;
    }
  }

  return false;
}

export function isSameOriginBackendHost(): boolean {
  if (typeof window === 'undefined' || isNativeShellOrigin()) return false;
  if (window.__NEURON_DESKTOP_BRIDGE__) return true;

  const host = window.location.hostname.toLowerCase();
  if (host.startsWith('ais-dev-')) return true;

  const isLocalExpressDev =
    (host === 'localhost' || host === '127.0.0.1') &&
    window.location.port === '3000';
  return isLocalExpressDev;
}

export function getRemoteApiBaseUrl(): string {
  if (API_BASE_URL) return API_BASE_URL;

  if (typeof window !== 'undefined') {
    const injected = normalizeBaseUrl(window.__NEURON_REMOTE_APP_URL__);
    if (injected) return injected;

    try {
      const saved = normalizeBaseUrl(
        window.localStorage.getItem('neuron_mind_api_base_url')
      );
      if (saved) return saved;
    } catch {
      // Ignore storage access errors
    }
  }

  return DEFAULT_SHARED_APP_URL;
}

export function resolveNativeApiBaseUrl(): string {
  return getRemoteApiBaseUrl() || DEFAULT_SHARED_APP_URL;
}

export function getEffectiveApiBaseUrl(): string {
  if (isNativeShellOrigin()) {
    return resolveNativeApiBaseUrl();
  }

  if (typeof window === 'undefined') {
    return API_BASE_URL;
  }

  if (isSameOriginBackendHost()) {
    return '';
  }

  if (API_BASE_URL) {
    const currentOrigin = window.location.origin?.replace(/\/+$/, '');
    if (currentOrigin === API_BASE_URL) {
      return '';
    }
    return API_BASE_URL;
  }

  return '';
}

export function ensureNativeApiBaseUrl(): string {
  if (isNativeShellOrigin()) {
    const resolved = resolveNativeApiBaseUrl();
    if (typeof window !== 'undefined' && !normalizeBaseUrl(window.__NEURON_REMOTE_APP_URL__)) {
      window.__NEURON_REMOTE_APP_URL__ = resolved;
    }
    return resolved;
  }
  return getEffectiveApiBaseUrl();
}

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const baseUrl = getEffectiveApiBaseUrl();
  if (baseUrl) {
    return `${baseUrl}${normalizedPath}`;
  }
  return normalizedPath;
}
