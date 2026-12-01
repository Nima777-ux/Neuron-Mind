import {
  Activity,
  ArrowDownCircle,
  ArrowUpCircle,
  Globe,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { buildApiUrl } from '../../config/runtimeEnv';
import { useLanguage } from '../../i18n/languageContext';
import { resilientFetchJson } from '../../services/apiClient';

interface InternetToolsViewProps {
  isOnline: boolean;
  onDraftInAssistant: (prompt: string) => void;
  onLogActivity: (entry: {
    category: 'system' | 'research';
    title: string;
    details?: string;
    status: 'success' | 'warning' | 'error';
  }) => void;
}

interface NetworkInfoResponse {
  clientIp: string;
  serverHost: string;
  activeInterfaces: Array<{
    name: string;
    family: string;
    address: string;
    internal: boolean;
  }>;
  timestamp: string;
}

interface SpeedTestResult {
  id: string;
  timestamp: string;
  pingMs: number;
  jitterMs: number;
  downloadMbps: number;
  uploadMbps: number;
  probeProvider: string;
  effectiveType?: string;
}

interface HostCheckResult {
  url: string;
  hostname: string;
  resolvedIp: string;
  ipFamily: number;
  dnsLatencyMs: number;
  httpLatencyMs: number;
  statusCode: number;
  reachable: boolean;
}

interface NavigatorConnectionLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  type?: string;
}

const HISTORY_KEY = 'neuron_mind_speed_history_v1';

function loadSpeedHistory(): SpeedTestResult[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SpeedTestResult[]).slice(0, 15) : [];
  } catch {
    return [];
  }
}

export function InternetToolsView({
  isOnline,
  onDraftInAssistant,
  onLogActivity,
}: InternetToolsViewProps) {
  const { language, formatDateTime } = useLanguage();

  const [networkInfo, setNetworkInfo] = useState<NetworkInfoResponse | null>(null);
  const [connInfo, setConnInfo] = useState<NavigatorConnectionLike | null>(null);

  // Speed Test state
  const [testing, setTesting] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'ping' | 'download' | 'upload' | 'done'>('idle');
  const [livePing, setLivePing] = useState<number | null>(null);
  const [liveJitter, setLiveJitter] = useState<number | null>(null);
  const [liveDownMbps, setLiveDownMbps] = useState<number | null>(null);
  const [liveUpMbps, setLiveUpMbps] = useState<number | null>(null);
  const [probeLabel, setProbeLabel] = useState<string>('');
  const [speedSamples, setSpeedSamples] = useState<number[]>([]);
  const [speedError, setSpeedError] = useState<string | null>(null);
  const [history, setHistory] = useState<SpeedTestResult[]>(() => loadSpeedHistory());
  const abortRef = useRef<AbortController | null>(null);

  // Domain reachability checker
  const [targetHost, setTargetHost] = useState('cloudflare.com');
  const [checkingHost, setCheckingHost] = useState(false);
  const [hostResult, setHostResult] = useState<HostCheckResult | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);

  const loadNetworkMeta = useCallback(async () => {
    const navConn = (
      navigator as Navigator & { connection?: NavigatorConnectionLike }
    ).connection;
    if (navConn) {
      setConnInfo({
        effectiveType: navConn.effectiveType,
        downlink: navConn.downlink,
        rtt: navConn.rtt,
        saveData: navConn.saveData,
        type: navConn.type,
      });
    }
    if (!isOnline) return;
    try {
      const data = await resilientFetchJson<NetworkInfoResponse>(
        '/api/network/info',
        {},
        { retries: 2, timeoutMs: 12000 }
      );
      setNetworkInfo(data);
    } catch {
      // ignore
    }
  }, [isOnline]);

  useEffect(() => {
    void loadNetworkMeta();
  }, [loadNetworkMeta]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
      // ignore storage errors
    }
  }, [history]);

  const stopSpeedTest = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setTesting(false);
    setPhase('idle');
  };

  const runSpeedTest = async () => {
    if (!isOnline || testing) return;
    const controller = new AbortController();
    abortRef.current = controller;

    setTesting(true);
    setSpeedError(null);
    setSpeedSamples([]);
    setLivePing(null);
    setLiveJitter(null);
    setLiveDownMbps(null);
    setLiveUpMbps(null);

    try {
      // 1. Ping & Jitter probes (prefer Cloudflare Edge, fallback to Neuron Mind server)
      setPhase('ping');
      let useExternalEdge = true;
      const pings: number[] = [];

      for (let i = 0; i < 8; i += 1) {
        if (controller.signal.aborted) throw new Error('Cancelled');
        const t0 = performance.now();
        try {
          if (useExternalEdge) {
            const r = await fetch(
              `https://speed.cloudflare.com/__down?bytes=0&r=${Date.now()}-${i}`,
              { cache: 'no-store', signal: controller.signal }
            );
            if (!r.ok) throw new Error('Edge probe failed');
          } else {
            await fetch(buildApiUrl(`/api/network/ping?r=${Date.now()}-${i}`), {
              cache: 'no-store',
              signal: controller.signal,
            });
          }
        } catch (err) {
          if (controller.signal.aborted) throw err;
          if (useExternalEdge && i === 0) {
            useExternalEdge = false;
            const tFallback = performance.now();
            await fetch(buildApiUrl(`/api/network/ping?r=${Date.now()}-${i}`), {
              cache: 'no-store',
              signal: controller.signal,
            });
            pings.push(Math.max(1, performance.now() - tFallback));
            continue;
          }
          throw err;
        }
        const elapsed = Math.max(1, performance.now() - t0);
        // Ignore first cold TLS/TCP handshake sample for average if we have multiple
        if (i > 0) pings.push(elapsed);
        setLivePing(Math.round(Math.min(...(pings.length ? pings : [elapsed]))));
      }

      const avgPing = Math.round(
        pings.reduce((acc, v) => acc + v, 0) / Math.max(1, pings.length)
      );
      let jitterSum = 0;
      for (let i = 1; i < pings.length; i += 1) {
        jitterSum += Math.abs(pings[i] - pings[i - 1]);
      }
      const jitter =
        pings.length > 1 ? Math.round((jitterSum / (pings.length - 1)) * 10) / 10 : 0;
      setLivePing(avgPing);
      setLiveJitter(jitter);

      const providerName = useExternalEdge ? 'Cloudflare Global Edge' : 'Neuron Mind Server';
      setProbeLabel(providerName);

      // 2. Progressive Download Speed Test (500 KB -> 2 MB -> 6 MB)
      setPhase('download');
      const downloadSizes = [500_000, 2_000_000, 6_000_000];
      const downMbpsList: number[] = [];

      for (const byteCount of downloadSizes) {
        if (controller.signal.aborted) throw new Error('Cancelled');
        const targetUrl = useExternalEdge
          ? `https://speed.cloudflare.com/__down?bytes=${byteCount}&r=${Date.now()}`
          : buildApiUrl(`/api/network/speedtest-download?bytes=${byteCount}&r=${Date.now()}`);

        const tStart = performance.now();
        const res = await fetch(targetUrl, { cache: 'no-store', signal: controller.signal });
        if (!res.ok) throw new Error(`Download probe error (${res.status})`);
        const buf = await res.arrayBuffer();
        const elapsedSec = Math.max(0.02, (performance.now() - tStart) / 1000);
        const mbps = Math.round(((buf.byteLength * 8) / elapsedSec / 1_000_000) * 100) / 100;
        downMbpsList.push(mbps);
        setLiveDownMbps(mbps);
        setSpeedSamples((prev) => [...prev, mbps]);
      }

      // Weighted toward largest payload for steady-state TCP throughput
      const finalDownload =
        downMbpsList.length >= 2
          ? Math.round(
              (downMbpsList[downMbpsList.length - 1] * 0.65 +
                downMbpsList[downMbpsList.length - 2] * 0.35) *
                100
            ) / 100
          : downMbpsList[0] ?? 0;
      setLiveDownMbps(finalDownload);

      // 3. Progressive Upload Speed Test (512 KB -> 1.5 MB)
      setPhase('upload');
      const uploadSizes = [512_000, 1_500_000];
      const upMbpsList: number[] = [];

      for (const byteCount of uploadSizes) {
        if (controller.signal.aborted) throw new Error('Cancelled');
        const payloadString = 'A'.repeat(byteCount);
        let mbps = 0;

        if (useExternalEdge) {
          try {
            const tStart = performance.now();
            const res = await fetch(`https://speed.cloudflare.com/__up?r=${Date.now()}`, {
              method: 'POST',
              body: payloadString,
              signal: controller.signal,
            });
            if (!res.ok) throw new Error('Edge upload rejected');
            const elapsedSec = Math.max(0.02, (performance.now() - tStart) / 1000);
            mbps = Math.round(((byteCount * 8) / elapsedSec / 1_000_000) * 100) / 100;
          } catch (err) {
            if (controller.signal.aborted) throw err;
            const tStart = performance.now();
            await fetch(buildApiUrl('/api/network/speedtest-upload'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ payload: payloadString }),
              signal: controller.signal,
            });
            const elapsedSec = Math.max(0.02, (performance.now() - tStart) / 1000);
            mbps = Math.round(((byteCount * 8) / elapsedSec / 1_000_000) * 100) / 100;
          }
        } else {
          const tStart = performance.now();
          await fetch(buildApiUrl('/api/network/speedtest-upload'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload: payloadString }),
            signal: controller.signal,
          });
          const elapsedSec = Math.max(0.02, (performance.now() - tStart) / 1000);
          mbps = Math.round(((byteCount * 8) / elapsedSec / 1_000_000) * 100) / 100;
        }

        upMbpsList.push(mbps);
        setLiveUpMbps(mbps);
        setSpeedSamples((prev) => [...prev, mbps]);
      }

      const finalUpload = upMbpsList[upMbpsList.length - 1] ?? 0;
      setLiveUpMbps(finalUpload);
      setPhase('done');

      const record: SpeedTestResult = {
        id: `spd-${Date.now()}`,
        timestamp: new Date().toISOString(),
        pingMs: avgPing,
        jitterMs: jitter,
        downloadMbps: finalDownload,
        uploadMbps: finalUpload,
        probeProvider: providerName,
        effectiveType: connInfo?.effectiveType,
      };
      setHistory((prev) => [record, ...prev].slice(0, 15));

      onLogActivity({
        category: 'system',
        title: `Internet Speed Test: ${finalDownload} Mbps down / ${finalUpload} Mbps up`,
        details: `Ping ${avgPing}ms · Jitter ${jitter}ms (${providerName})`,
        status: 'success',
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setSpeedError(err instanceof Error ? err.message : 'Speed test failed.');
        setPhase('idle');
      }
    } finally {
      setTesting(false);
      abortRef.current = null;
    }
  };

  const handleCheckHost = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetHost.trim() || !isOnline || checkingHost) return;
    setCheckingHost(true);
    setHostError(null);
    try {
      const payload = await resilientFetchJson<HostCheckResult & { error?: { message?: string } }>(
        '/api/network/check-host',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: targetHost.trim() }),
        },
        { retries: 2, timeoutMs: 25000 }
      );
      if (!payload?.hostname) {
        throw new Error(payload?.error?.message || 'Host check failed.');
      }
      setHostResult(payload as HostCheckResult);
      onLogActivity({
        category: 'research',
        title: `Checked domain latency: ${payload.hostname}`,
        details: `HTTP ${payload.statusCode} · DNS ${payload.dnsLatencyMs}ms · HTTP ${payload.httpLatencyMs}ms`,
        status: 'success',
      });
    } catch (err) {
      setHostError(err instanceof Error ? err.message : 'Unable to reach target domain.');
    } finally {
      setCheckingHost(false);
    }
  };

  const sparkMax = Math.max(10, ...speedSamples);
  const readinessSummary =
    liveDownMbps === null
      ? null
      : liveDownMbps >= 50
        ? language === 'fa'
          ? 'عالی برای استریم 4K، دانلود سریع، تماس ویدیویی و بازی آنلاین'
          : 'Ready for 4K streaming, fast downloads, HD video calls, and gaming'
        : liveDownMbps >= 15
          ? language === 'fa'
            ? 'مناسب برای استریم HD و جلسات ویدیویی پایدار'
            : 'Good for HD streaming, cloud apps, and stable video calls'
          : language === 'fa'
            ? 'سرعت محدود — مناسب برای وب‌گردی و پیام‌رسانی'
            : 'Basic bandwidth — suitable for browsing and messaging';

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFD] dark:bg-[#18181B] px-4 lg:px-8 py-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#1E3A8A]/80 dark:text-zinc-400">
              {language === 'fa' ? 'سنجش سرعت وای‌فای و ابزارهای شبکه' : 'Wi-Fi Speed & Network Diagnostics'}
            </p>
            <h2 className="font-display text-2xl lg:text-3xl font-semibold tracking-tight text-[#0B1B3B] dark:text-zinc-100">
              {language === 'fa' ? 'تست سرعت اینترنت و شبکه' : 'Internet & Speed Tools'}
            </h2>
            <p className="text-sm lg:text-base text-slate-600 dark:text-zinc-300 max-w-2xl leading-relaxed">
              {language === 'fa'
                ? 'سنجش واقعی سرعت دانلود، آپلود، پینگ و جیتر شبکه وای‌فای متصل به دستگاه شما به همراه بررسی دسترسی و پینگ دامنه‌ها.'
                : 'Measure real download/upload throughput, ping, and jitter on your active Wi-Fi/internet connection, plus inspect DNS and HTTP latency for any domain.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadNetworkMeta()}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{language === 'fa' ? 'به‌روزرسانی شبکه' : 'Refresh Link Info'}</span>
          </button>
        </section>

        {!isOnline ? (
          <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-950/45 flex items-center gap-3 text-xs text-amber-950 dark:text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {language === 'fa'
                ? 'دستگاه به اینترنت متصل نیست. پس از اتصال به وای‌فای تست را اجرا کنید.'
                : 'Your device appears offline. Connect to Wi-Fi or mobile data to run live speed tests.'}
            </span>
          </div>
        ) : null}

        {/* Active Connection Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-1">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>{language === 'fa' ? 'وضعیت اتصال' : 'Connection Status'}</span>
              <Wifi className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold text-[#0B1B3B] dark:text-white">
              {isOnline
                ? `${language === 'fa' ? 'متصل' : 'Online'}${connInfo?.type ? ` (${connInfo.type})` : ''}`
                : language === 'fa'
                  ? 'آفلاین'
                  : 'Offline'}
            </p>
            <p className="text-xs font-mono text-slate-500 dark:text-zinc-400">
              {connInfo?.effectiveType ? `Link: ${connInfo.effectiveType.toUpperCase()}` : 'Wi-Fi / Broadband'}
              {typeof connInfo?.downlink === 'number' ? ` · Est ${connInfo.downlink} Mbps` : ''}
            </p>
          </div>

          <div className="p-4 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-1">
            <span className="text-xs text-slate-500 dark:text-zinc-400">
              {language === 'fa' ? 'نشانی IP کلاینت' : 'Client IP Address'}
            </span>
            <p dir="ltr" className="font-mono text-sm font-semibold text-[#0B1B3B] dark:text-white truncate">
              {networkInfo?.clientIp || '—'}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
              {probeLabel || 'Cloudflare / API Edge'}
            </p>
          </div>

          <div className="p-4 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-1">
            <span className="text-xs text-slate-500 dark:text-zinc-400">
              {language === 'fa' ? 'RTT مرورگر' : 'Browser Reported RTT'}
            </span>
            <p className="font-mono text-sm font-semibold text-[#0B1B3B] dark:text-white">
              {typeof connInfo?.rtt === 'number' ? `${connInfo.rtt} ms` : '—'}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {connInfo?.saveData ? 'Data Saver ON' : 'Standard Transfer'}
            </p>
          </div>
        </section>

        {/* Speed Test Card */}
        <section className="p-5 sm:p-6 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-zinc-100">
                {language === 'fa' ? 'سنجش لحظه‌ای سرعت وای‌فای' : 'Live Wi-Fi & Internet Speed Test'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-zinc-300">
                {phase === 'idle'
                  ? language === 'fa'
                    ? 'برای شروع تست پینگ، دانلود و آپلود دکمه زیر را بزنید.'
                    : 'Click Start Speed Test to measure latency, download, and upload speeds.'
                  : phase === 'ping'
                    ? language === 'fa'
                      ? 'در حال اندازه‌گیری پینگ و جیتر...'
                      : 'Measuring Ping & Jitter...'
                    : phase === 'download'
                      ? language === 'fa'
                        ? 'در حال سنجش سرعت دانلود...'
                        : 'Testing Download Speed...'
                      : phase === 'upload'
                        ? language === 'fa'
                          ? 'در حال سنجش سرعت آپلود...'
                          : 'Testing Upload Speed...'
                        : language === 'fa'
                          ? `تست کامل شد (${probeLabel})`
                          : `Completed via ${probeLabel}`}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {testing ? (
                <button
                  type="button"
                  onClick={stopSpeedTest}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-red-200 dark:border-red-500/35 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50"
                >
                  <Square className="h-4 w-4" aria-hidden="true" />
                  <span>{language === 'fa' ? 'توقف' : 'Stop'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => void runSpeedTest()}
                  className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:opacity-45 text-white transition-colors"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>{language === 'fa' ? 'شروع تست سرعت' : 'Start Speed Test'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-4 rounded-xl bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400">
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{language === 'fa' ? 'پینگ (Ping)' : 'Ping'}</span>
              </div>
              <p className="font-mono text-2xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {livePing !== null ? `${livePing} ms` : '—'}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400">
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{language === 'fa' ? 'جیتر (Jitter)' : 'Jitter'}</span>
              </div>
              <p className="font-mono text-2xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {liveJitter !== null ? `${liveJitter} ms` : '—'}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
                <ArrowDownCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{language === 'fa' ? 'دانلود (Download)' : 'Download'}</span>
              </div>
              <p className="font-mono text-2xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {liveDownMbps !== null ? `${liveDownMbps}` : '—'}{' '}
                <span className="text-xs font-normal text-slate-500">Mbps</span>
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-[#102A5C] dark:text-zinc-300">
                <ArrowUpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{language === 'fa' ? 'آپلود (Upload)' : 'Upload'}</span>
              </div>
              <p className="font-mono text-2xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {liveUpMbps !== null ? `${liveUpMbps}` : '—'}{' '}
                <span className="text-xs font-normal text-slate-500">Mbps</span>
              </p>
            </div>
          </div>

          {speedSamples.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'نمودار مراحل تست (Mbps)' : 'Throughput Stage Samples (Mbps)'}
              </p>
              <div className="flex items-end gap-2 h-16 p-2 rounded-lg bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800">
                {speedSamples.map((val, idx) => (
                  <div
                    key={idx}
                    className="flex-1 bg-[#102A5C] dark:bg-zinc-400 rounded-t transition-all"
                    style={{ height: `${Math.max(12, Math.round((val / sparkMax) * 100))}%` }}
                    title={`${val} Mbps`}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {readinessSummary ? (
            <div className="p-3 rounded-lg bg-[#EAF0FA] dark:bg-[#27272B] border border-blue-900/10 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#0B1B3B] dark:text-zinc-100">
                {readinessSummary}
              </span>
              <button
                type="button"
                onClick={() =>
                  onDraftInAssistant(
                    `My current Wi-Fi speed test recorded ${liveDownMbps} Mbps download, ${liveUpMbps} Mbps upload, ${livePing} ms ping, and ${liveJitter} ms jitter. How can I optimize Wi-Fi performance and latency?`
                  )
                }
                className="font-semibold text-[#102A5C] dark:text-zinc-300 hover:underline"
              >
                {language === 'fa' ? 'درخواست تحلیل از دستیار' : 'Ask Assistant'}
              </button>
            </div>
          ) : null}

          {speedError ? (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs text-red-800 dark:text-red-200">
              {speedError}
            </div>
          ) : null}
        </section>

        {/* Domain Latency & DNS Reachability Tool */}
        <section className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-4">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-zinc-100">
              {language === 'fa' ? 'بررسی پینگ، DNS و وضعیت سایت‌ها' : 'Domain DNS & HTTP Latency Checker'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-zinc-300">
              {language === 'fa'
                ? 'آدرس هر دامنه یا وب‌سایت را وارد کنید تا زمان پاسخ DNS، آی‌پی مقصد و وضعیت HTTP بررسی شود.'
                : 'Inspect DNS lookup latency, resolved IP address, and HTTP status for any public domain.'}
            </p>
          </div>

          <form onSubmit={(e) => void handleCheckHost(e)} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              dir="ltr"
              value={targetHost}
              onChange={(e) => setTargetHost(e.target.value)}
              placeholder="cloudflare.com"
              className="flex-1 min-h-[42px] px-3.5 py-2 text-sm font-mono rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:outline-none focus:border-[#102A5C] dark:focus:border-zinc-500"
            />
            <button
              type="submit"
              disabled={!targetHost.trim() || !isOnline || checkingHost}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:opacity-45 rounded-lg whitespace-nowrap"
            >
              {checkingHost ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Globe className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{language === 'fa' ? 'بررسی دامنه' : 'Check Host'}</span>
            </button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {['cloudflare.com', 'google.com', 'github.com', 'wikipedia.org'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setTargetHost(preset)}
                className="px-2.5 py-1 text-[11px] font-mono rounded border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]"
              >
                {preset}
              </button>
            ))}
          </div>

          {hostError ? (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs text-red-800 dark:text-red-200">
              {hostError}
            </div>
          ) : null}

          {hostResult ? (
            <dl
              dir="ltr"
              className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-xl bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800 text-xs"
            >
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Resolved IP</dt>
                <dd className="font-mono font-semibold text-[#0B1B3B] dark:text-white mt-0.5">
                  {hostResult.resolvedIp} (IPv{hostResult.ipFamily})
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">DNS Lookup</dt>
                <dd className="font-mono font-semibold text-[#0B1B3B] dark:text-white mt-0.5">
                  {hostResult.dnsLatencyMs} ms
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">HTTP Response</dt>
                <dd className="font-mono font-semibold text-[#0B1B3B] dark:text-white mt-0.5">
                  {hostResult.httpLatencyMs} ms
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-zinc-400">Status Code</dt>
                <dd className="font-mono font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">
                  HTTP {hostResult.statusCode}
                </dd>
              </div>
            </dl>
          ) : null}
        </section>

        {/* Speed Test History */}
        {history.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#1E3A8A]/80 dark:text-zinc-400">
                {language === 'fa' ? 'تاریخچه تست‌های سرعت' : 'Speed Test History'}
              </h3>
              <button
                type="button"
                onClick={() => setHistory([])}
                className="inline-flex items-center gap-1 text-xs text-red-700 dark:text-red-300 hover:underline"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{language === 'fa' ? 'پاک کردن تاریخچه' : 'Clear History'}</span>
              </button>
            </div>
            <div className="overflow-x-auto border border-blue-900/15 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#1E1E22]">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-blue-950/10 dark:border-zinc-800 bg-[#EFF4FB] dark:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 font-medium">
                    <th className="py-2.5 px-3 text-start">{language === 'fa' ? 'زمان' : 'Time'}</th>
                    <th className="py-2.5 px-3 text-start">{language === 'fa' ? 'دانلود' : 'Download'}</th>
                    <th className="py-2.5 px-3 text-start">{language === 'fa' ? 'آپلود' : 'Upload'}</th>
                    <th className="py-2.5 px-3 text-start">{language === 'fa' ? 'پینگ / جیتر' : 'Ping / Jitter'}</th>
                    <th className="py-2.5 px-3 text-start">{language === 'fa' ? 'سرور' : 'Probe'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-950/10 dark:divide-zinc-800">
                  {history.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-zinc-300">
                        {formatDateTime(item.timestamp)}
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                        {item.downloadMbps} Mbps
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-[#102A5C] dark:text-zinc-300">
                        {item.uploadMbps} Mbps
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 dark:text-zinc-200">
                        {item.pingMs} ms / {item.jitterMs} ms
                      </td>
                      <td className="py-2 px-3 text-slate-500 dark:text-zinc-400">
                        {item.probeProvider}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
