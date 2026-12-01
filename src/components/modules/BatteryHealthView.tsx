import {
  Activity,
  ArrowRight,
  Battery,
  BatteryCharging,
  Check,
  Copy,
  FileUp,
  Gauge,
  Info,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useLanguage } from '../../i18n/languageContext';
import { resilientFetchJson } from '../../services/apiClient';

interface BatteryHealthViewProps {
  onDraftInAssistant: (prompt: string) => void;
  onLogActivity: (entry: {
    category: 'system';
    title: string;
    details?: string;
    status: 'success' | 'warning' | 'error';
  }) => void;
}

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
  level: number;
}

interface ServerBatteryEntry {
  name: string;
  capacityPercent: number | null;
  capacityLevel?: string | null;
  status: string | null;
  technology: string | null;
  manufacturer: string | null;
  modelName: string | null;
  energyFullMwh: number | null;
  energyFullDesignMwh: number | null;
  voltageNowMv?: number | null;
  voltageDesignMv?: number | null;
  powerNowW?: number | null;
  tempC?: number | null;
  cycleCount: number | null;
  healthPercent: number | null;
}

interface ServerBatteryResponse {
  hardwareDetected: boolean;
  acOnline: boolean | null;
  batteries: ServerBatteryEntry[];
  platform: string;
  timestamp: string;
}

interface ParsedBatteryReport {
  batteryName?: string;
  manufacturer?: string;
  chemistry?: string;
  serialNumber?: string;
  designCapacityMwh?: number;
  fullChargeCapacityMwh?: number;
  cycleCount?: number;
  activeEstimateFull?: string;
  activeEstimateDesign?: string;
}

const WORKLOAD_PRESETS = [
  { id: 'eco', watts: 6, labelEn: 'Eco Reading', labelFa: 'مطالعه کم‌مصرف' },
  { id: 'office', watts: 11, labelEn: 'Office / Web', labelFa: 'اداری و وب' },
  { id: 'dev', watts: 20, labelEn: 'Dev / Media', labelFa: 'کدنویسی و ویدیو' },
  { id: 'peak', watts: 35, labelEn: 'Peak Load', labelFa: 'پردازش سنگین' },
] as const;

const DIAGNOSTIC_COMMANDS = [
  { id: 'report', cmd: 'powercfg /batteryreport', descEn: 'Capacity & cycle history HTML', descFa: 'گزارش کامل ظرفیت و چرخه‌ها' },
  { id: 'energy', cmd: 'powercfg /energy', descEn: '60s efficiency & wake-timer audit', descFa: 'بررسی ۶۰ ثانیه‌ای راندمان و مصرف' },
  { id: 'sleep', cmd: 'powercfg /sleepstudy', descEn: 'Modern standby drain log', descFa: 'گزارش مصرف در حالت خواب' },
] as const;

function formatDurationSeconds(sec: number, language: 'en' | 'fa'): string {
  if (!Number.isFinite(sec) || sec <= 0 || sec === Infinity) {
    return language === 'fa' ? 'در حال محاسبه / نامشخص' : 'Calculating / Unavailable';
  }
  const hours = Math.floor(sec / 3600);
  const mins = Math.round((sec % 3600) / 60);
  if (language === 'fa') {
    return hours > 0 ? `${hours} ساعت و ${mins} دقیقه` : `${mins} دقیقه`;
  }
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

function formatHoursDecimal(hoursVal: number, language: 'en' | 'fa'): string {
  if (!Number.isFinite(hoursVal) || hoursVal <= 0) return '—';
  const totalMins = Math.round(hoursVal * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (language === 'fa') {
    return h > 0 ? `${h} ساعت و ${m} د` : `${m} دقیقه`;
  }
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function parseNumberMatch(text: string): number | undefined {
  const cleaned = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  if (!cleaned) return undefined;
  const val = Number(cleaned[1]);
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

function parseWindowsBatteryReportHtml(html: string): ParsedBatteryReport {
  const result: ParsedBatteryReport = {};
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const rows = Array.from(doc.querySelectorAll('tr'));

  for (const row of rows) {
    const cells = Array.from(row.querySelectorAll('td, th')).map((c) =>
      (c.textContent ?? '').replace(/\s+/g, ' ').trim()
    );
    if (cells.length < 2) continue;
    const label = cells[0].toUpperCase();
    const val = cells[1];

    if (label.includes('DESIGN CAPACITY') && !result.designCapacityMwh) {
      result.designCapacityMwh = parseNumberMatch(val);
    } else if (label.includes('FULL CHARGE CAPACITY') && !result.fullChargeCapacityMwh) {
      result.fullChargeCapacityMwh = parseNumberMatch(val);
    } else if (label.includes('CYCLE COUNT') && !result.cycleCount) {
      result.cycleCount = parseNumberMatch(val);
    } else if (label === 'NAME' && !result.batteryName && val && val !== '-') {
      result.batteryName = val;
    } else if (label === 'MANUFACTURER' && !result.manufacturer && val && val !== '-') {
      result.manufacturer = val;
    } else if (label === 'CHEMISTRY' && !result.chemistry && val && val !== '-') {
      result.chemistry = val;
    } else if (label === 'SERIAL NUMBER' && !result.serialNumber && val && val !== '-') {
      result.serialNumber = val;
    } else if (label.includes('AT FULL CHARGE') && cells.length >= 2 && /\d+:\d+/.test(val)) {
      result.activeEstimateFull = val;
    } else if (label.includes('AT DESIGN CAPACITY') && cells.length >= 2 && /\d+:\d+/.test(val)) {
      result.activeEstimateDesign = val;
    }
  }

  const plainText = (doc.body?.textContent ?? html).replace(/\s+/g, ' ');
  if (!result.designCapacityMwh) {
    const m = plainText.match(/DESIGN CAPACITY\s+([\d,]+)\s*mWh/i);
    if (m) result.designCapacityMwh = parseNumberMatch(m[1]);
  }
  if (!result.fullChargeCapacityMwh) {
    const m = plainText.match(/FULL CHARGE CAPACITY\s+([\d,]+)\s*mWh/i);
    if (m) result.fullChargeCapacityMwh = parseNumberMatch(m[1]);
  }
  if (!result.cycleCount) {
    const m = plainText.match(/CYCLE COUNT\s+([\d,]+)/i);
    if (m) result.cycleCount = parseNumberMatch(m[1]);
  }

  return result;
}

export function BatteryHealthView({
  onDraftInAssistant,
  onLogActivity,
}: BatteryHealthViewProps) {
  const { language, formatNumber } = useLanguage();

  // Live Browser Battery Status API
  const [browserSupported, setBrowserSupported] = useState<boolean | null>(null);
  const [liveLevel, setLiveLevel] = useState<number | null>(null);
  const [liveCharging, setLiveCharging] = useState<boolean | null>(null);
  const [chargingTimeSec, setChargingTimeSec] = useState<number>(Infinity);
  const [dischargingTimeSec, setDischargingTimeSec] = useState<number>(Infinity);
  const [drainRatePerHour, setDrainRatePerHour] = useState<number | null>(null);
  const initialSampleRef = useRef<{ level: number; ts: number } | null>(null);

  // Server OS sysfs telemetry
  const [serverBattery, setServerBattery] = useState<ServerBatteryResponse | null>(null);
  const [loadingServer, setLoadingServer] = useState(false);

  // Capacity, Wear & Efficiency Calculator
  const [designMwh, setDesignMwh] = useState('');
  const [fullChargeMwh, setFullChargeMwh] = useState('');
  const [cycleCountInput, setCycleCountInput] = useState('');
  const [nominalVoltage, setNominalVoltage] = useState<number>(11.4);
  const [workloadWatts, setWorkloadWatts] = useState<number>(11);
  const [parsedReport, setParsedReport] = useState<ParsedBatteryReport | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const loadServerBattery = useCallback(async () => {
    setLoadingServer(true);
    try {
      const data = await resilientFetchJson<ServerBatteryResponse>(
        '/api/system/battery',
        {},
        { retries: 2, timeoutMs: 12000 }
      );
      setServerBattery(data);
      const primary = data.batteries[0];
      if (primary) {
        if (primary.energyFullDesignMwh && !designMwh) {
          setDesignMwh(String(primary.energyFullDesignMwh));
        }
        if (primary.energyFullMwh && !fullChargeMwh) {
          setFullChargeMwh(String(primary.energyFullMwh));
        }
        if (primary.cycleCount !== null && !cycleCountInput) {
          setCycleCountInput(String(primary.cycleCount));
        }
        if (primary.voltageDesignMv && primary.voltageDesignMv > 3000) {
          setNominalVoltage(Math.round((primary.voltageDesignMv / 1000) * 10) / 10);
        }
      }
    } catch {
      // ignore offline
    } finally {
      setLoadingServer(false);
    }
  }, [designMwh, fullChargeMwh, cycleCountInput]);

  useEffect(() => {
    void loadServerBattery();
  }, [loadServerBattery]);

  useEffect(() => {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<BatteryManagerLike>;
    };
    if (typeof nav.getBattery !== 'function') {
      setBrowserSupported(false);
      return;
    }

    let active = true;
    let manager: BatteryManagerLike | null = null;

    const syncFromManager = (bat: BatteryManagerLike) => {
      if (!active) return;
      const pct = Math.round(bat.level * 100);
      setLiveLevel(pct);
      setLiveCharging(bat.charging);
      setChargingTimeSec(bat.chargingTime);
      setDischargingTimeSec(bat.dischargingTime);

      const now = Date.now();
      if (!initialSampleRef.current) {
        initialSampleRef.current = { level: bat.level * 100, ts: now };
      } else {
        const elapsedHours = (now - initialSampleRef.current.ts) / (1000 * 60 * 60);
        if (elapsedHours >= 0.01) {
          const delta = bat.level * 100 - initialSampleRef.current.level;
          setDrainRatePerHour(Math.round((delta / elapsedHours) * 10) / 10);
        }
      }
    };

    const handler = () => {
      if (manager) syncFromManager(manager);
    };

    nav
      .getBattery()
      .then((bat) => {
        if (!active) return;
        manager = bat;
        setBrowserSupported(true);
        syncFromManager(bat);
        bat.addEventListener('levelchange', handler);
        bat.addEventListener('chargingchange', handler);
        bat.addEventListener('chargingtimechange', handler);
        bat.addEventListener('dischargingtimechange', handler);
      })
      .catch(() => {
        if (active) setBrowserSupported(false);
      });

    return () => {
      active = false;
      if (manager) {
        manager.removeEventListener('levelchange', handler);
        manager.removeEventListener('chargingchange', handler);
        manager.removeEventListener('chargingtimechange', handler);
        manager.removeEventListener('dischargingtimechange', handler);
      }
    };
  }, []);

  const handleReportUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReportError(null);
    try {
      const html = await file.text();
      const parsed = parseWindowsBatteryReportHtml(html);
      if (!parsed.designCapacityMwh && !parsed.fullChargeCapacityMwh) {
        throw new Error(
          language === 'fa'
            ? 'مقادیر Design Capacity یا Full Charge Capacity در این فایل پیدا نشد. مطمئن شوید خروجی HTML دستور powercfg /batteryreport است.'
            : 'Could not find DESIGN CAPACITY or FULL CHARGE CAPACITY in this HTML file. Please upload a valid Windows powercfg /batteryreport HTML report.'
        );
      }
      setParsedReport(parsed);
      if (parsed.designCapacityMwh) setDesignMwh(String(parsed.designCapacityMwh));
      if (parsed.fullChargeCapacityMwh) setFullChargeMwh(String(parsed.fullChargeCapacityMwh));
      if (parsed.cycleCount !== undefined) setCycleCountInput(String(parsed.cycleCount));

      onLogActivity({
        category: 'system',
        title: `Analyzed Windows battery report: ${file.name}`,
        details:
          parsed.designCapacityMwh && parsed.fullChargeCapacityMwh
            ? `${parsed.fullChargeCapacityMwh} / ${parsed.designCapacityMwh} mWh`
            : undefined,
        status: 'success',
      });
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Unable to parse report.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCopyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(id);
      setTimeout(() => setCopiedCmd((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const primaryOsBattery = serverBattery?.batteries[0];
  const designNum = Number(designMwh);
  const fullNum = Number(fullChargeMwh);
  const cycleNum = Number(cycleCountInput);

  const hasValidCapacity =
    Number.isFinite(designNum) && designNum > 0 && Number.isFinite(fullNum) && fullNum > 0;
  const hasFullCharge = Number.isFinite(fullNum) && fullNum > 0;

  const healthPct = hasValidCapacity
    ? Math.min(100, Math.round((fullNum / designNum) * 1000) / 10)
    : null;
  const wearPct = healthPct !== null ? Math.max(0, Math.round((100 - healthPct) * 10) / 10) : null;
  const lostMwh = hasValidCapacity ? Math.max(0, Math.round(designNum - fullNum)) : null;

  const effectiveWhRef = hasFullCharge ? fullNum / 1000 : 50; // fallback 50Wh reference only labeled clearly when capacity not entered
  const currentChargeFraction = liveLevel !== null ? liveLevel / 100 : 0.8;
  const storedWh = hasFullCharge
    ? Math.round((fullNum / 1000) * currentChargeFraction * 100) / 100
    : null;
  const optimalWindowMinWh = hasFullCharge ? Math.round((fullNum * 0.2) / 10) / 100 : null;
  const optimalWindowMaxWh = hasFullCharge ? Math.round((fullNum * 0.8) / 10) / 100 : null;
  const equivalentMah = hasFullCharge && nominalVoltage > 0
    ? Math.round(fullNum / nominalVoltage)
    : null;

  const hasCycleCount =
    Number.isFinite(cycleNum) && cycleCountInput.trim() !== '' && cycleNum >= 0;
  const remainingHealthyCycles = hasCycleCount ? Math.max(0, Math.round(800 - cycleNum)) : null;
  const wearPer100Cycles =
    hasCycleCount && cycleNum >= 5 && wearPct !== null
      ? Math.round((wearPct / (cycleNum / 100)) * 100) / 100
      : null;

  const estimatedLiveWatts =
    primaryOsBattery?.powerNowW !== null && primaryOsBattery?.powerNowW !== undefined
      ? primaryOsBattery.powerNowW
      : drainRatePerHour !== null && hasFullCharge && drainRatePerHour !== 0
        ? Math.round(Math.abs(drainRatePerHour / 100) * (fullNum / 1000) * 10) / 10
        : null;

  const safeWatts = Math.max(2, Math.min(120, Number.isFinite(workloadWatts) ? workloadWatts : 11));
  const fullRuntimeHours = effectiveWhRef / safeWatts;
  const currentRuntimeHours = (effectiveWhRef * currentChargeFraction) / safeWatts;
  const ecoGainHours = effectiveWhRef / 6 - effectiveWhRef / 20;

  const healthGrade =
    healthPct === null
      ? null
      : healthPct >= 90
        ? { label: language === 'fa' ? 'عالی' : 'Excellent', tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-500/30' }
        : healthPct >= 80
          ? { label: language === 'fa' ? 'خوب' : 'Good', tone: 'text-[#102A5C] dark:text-zinc-200 bg-[#EAF0FA] dark:bg-[#27272B] border-blue-900/15 dark:border-zinc-700' }
          : healthPct >= 65
            ? { label: language === 'fa' ? 'متوسط (استهلاک قابل توجه)' : 'Fair (Noticeable Wear)', tone: 'text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-500/30' }
            : { label: language === 'fa' ? 'ضعیف — نیاز به تعویض باتری' : 'Degraded — Replacement Advised', tone: 'text-red-800 dark:text-red-200 bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-500/30' };

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFD] dark:bg-[#18181B] px-4 lg:px-8 py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#1E3A8A]/80 dark:text-zinc-400">
              {language === 'fa' ? 'پایش واقعی سخت‌افزار و تحلیل استهلاک باتری' : 'Live Power Telemetry & Wear Diagnostics'}
            </p>
            <h2 className="font-display text-2xl lg:text-3xl font-semibold tracking-tight text-[#0B1B3B] dark:text-zinc-100">
              {language === 'fa' ? 'تحلیلگر سلامت باتری' : 'Battery Health Analyzer'}
            </h2>
            <p className="text-sm lg:text-base text-slate-600 dark:text-zinc-300 max-w-2xl leading-relaxed">
              {language === 'fa'
                ? 'نمایش وضعیت لحظه‌ای باتری، ویژگی‌های بهره‌وری انرژی، سنسورهای سیستم و محاسبه دقیق سلامت و استهلاک از گزارش ویندوز.'
                : 'Reads live device battery telemetry, OS power sensors when exposed, efficient energy properties, and true cell wear from Windows battery reports.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadServerBattery()}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] shrink-0 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingServer ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{language === 'fa' ? 'به‌روزرسانی حسگرها' : 'Refresh Telemetry'}</span>
          </button>
        </section>

        {/* Live Browser Battery Status */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>{language === 'fa' ? 'درصد شارژ فعلی' : 'Live Charge Level'}</span>
              {liveCharging ? (
                <BatteryCharging className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Battery className="h-4 w-4 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
              )}
            </div>
            <p className="font-mono text-3xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
              {liveLevel !== null ? `${formatNumber(liveLevel)}%` : '—'}
            </p>
            <div className="h-2 rounded-full bg-slate-200 dark:bg-[#18181B] overflow-hidden">
              <div
                className={`h-full transition-all ${
                  liveCharging
                    ? 'bg-emerald-600'
                    : (liveLevel ?? 0) <= 20
                      ? 'bg-red-600'
                      : 'bg-[#102A5C] dark:bg-zinc-400'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, liveLevel ?? 0))}%` }}
              />
            </div>
          </div>

          <div className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>{language === 'fa' ? 'وضعیت اتصال برق' : 'Power Source'}</span>
              <PlugZap className="h-4 w-4 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
            </div>
            <p className="text-lg font-semibold text-[#0B1B3B] dark:text-white">
              {liveCharging === null
                ? browserSupported === false
                  ? language === 'fa'
                    ? 'API مرورگر مسدود/پشتیبانی‌نشده'
                    : 'Not Exposed by Browser'
                  : '—'
                : liveCharging
                  ? language === 'fa'
                    ? 'در حال شارژ (متصل به آداپتور)'
                    : 'Charging (AC Connected)'
                  : language === 'fa'
                    ? 'در حال مصرف از باتری'
                    : 'On Battery Power'}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {liveCharging
                ? `${language === 'fa' ? 'زمان تا شارژ کامل: ' : 'Time to full: '}${formatDurationSeconds(chargingTimeSec, language)}`
                : `${language === 'fa' ? 'زمان تخمینی باقی‌مانده: ' : 'Remaining: '}${formatDurationSeconds(dischargingTimeSec, language)}`}
            </p>
          </div>

          <div className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>{language === 'fa' ? 'نرخ تغییر در این نشست' : 'Session Rate & OS Sensor'}</span>
              <Activity className="h-4 w-4 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
            </div>
            <p className="font-mono text-lg font-semibold tabular-nums text-[#0B1B3B] dark:text-white">
              {drainRatePerHour !== null
                ? `${drainRatePerHour > 0 ? '+' : ''}${drainRatePerHour}% / hr`
                : primaryOsBattery
                  ? `${primaryOsBattery.capacityPercent ?? '—'}% (OS)`
                  : language === 'fa'
                    ? 'پایش فعال'
                    : 'Monitoring'}
            </p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {serverBattery?.hardwareDetected
                ? `Linux sysfs: ${serverBattery.batteries.map((b) => b.name).join(', ')}`
                : language === 'fa'
                  ? 'سرور ابری بدون باتری فیزیکی است (از گزارش زیر استفاده کنید).'
                  : `Host (${serverBattery?.platform ?? 'server'}) exposes no /sys battery hardware.`}
            </p>
          </div>
        </section>

        {browserSupported === false ? (
          <div className="p-4 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-[#EAF0FA] dark:bg-[#27272B]/70 flex items-start gap-3 text-xs text-[#0B1B3B] dark:text-zinc-100">
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
            <p className="leading-relaxed">
              {language === 'fa'
                ? 'مرورگرهای Safari/Firefox به دلایل حریم خصوصی اطلاعات سخت‌افزاری باتری را پنهان می‌کنند. در Chrome/Edge درصد شارژ زنده نمایش داده می‌شود و برای درصد سلامت واقعی (mWh) می‌توانید گزارش powercfg ویندوز را در بخش زیر بارگذاری کنید.'
                : 'Firefox and Safari do not expose the Battery Status API for privacy reasons. Use Chrome/Edge for live charge telemetry, and upload a Windows powercfg /batteryreport below to inspect exact capacity wear and cycle health.'}
            </p>
          </div>
        ) : null}

        {/* Windows Battery Report Analyzer + Wear Calculator */}
        <section className="p-5 sm:p-6 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h3 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-zinc-100">
                {language === 'fa'
                  ? 'تحلیلگر ظرفیت و استهلاک (Design vs Full Charge)'
                  : 'Battery Capacity & Wear Analyzer'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-zinc-300">
                {language === 'fa'
                  ? 'فایل HTML خروجی دستور powercfg /batteryreport در ویندوز را آپلود کنید یا مقادیر mWh را وارد نمایید.'
                  : 'Upload your Windows powercfg /batteryreport HTML file or enter Design & Full Charge capacity (mWh).'}
              </p>
            </div>

            <label className="min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 cursor-pointer shrink-0 whitespace-nowrap">
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {language === 'fa' ? 'آپلود battery-report.html' : 'Upload battery-report.html'}
              </span>
              <input
                type="file"
                accept=".html,.htm"
                onChange={(e) => void handleReportUpload(e)}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {DIAGNOSTIC_COMMANDS.map((item) => (
              <div
                key={item.id}
                className="px-3 py-2.5 rounded-lg bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <code dir="ltr" className="block font-mono text-xs text-[#102A5C] dark:text-zinc-300 font-semibold truncate">
                    {item.cmd}
                  </code>
                  <span className="block text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                    {language === 'fa' ? item.descFa : item.descEn}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCommand(item.id, item.cmd)}
                  aria-label={`Copy ${item.cmd}`}
                  className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-md border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] text-slate-600 dark:text-zinc-300 hover:text-[#102A5C] dark:hover:text-white shrink-0"
                >
                  {copiedCmd === item.id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            ))}
          </div>

          {reportError ? (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs text-red-800 dark:text-red-200">
              {reportError}
            </div>
          ) : null}

          {parsedReport ? (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap gap-x-4 gap-y-1">
              {parsedReport.batteryName ? <span>Model: {parsedReport.batteryName}</span> : null}
              {parsedReport.manufacturer ? <span>Vendor: {parsedReport.manufacturer}</span> : null}
              {parsedReport.chemistry ? <span>Chemistry: {parsedReport.chemistry}</span> : null}
              {parsedReport.serialNumber ? <span>Serial: {parsedReport.serialNumber}</span> : null}
              {parsedReport.activeEstimateFull ? (
                <span>Full-Charge Est: {parsedReport.activeEstimateFull}</span>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                {language === 'fa' ? 'ظرفیت کارخانه (Design mWh)' : 'Design Capacity (mWh)'}
              </label>
              <input
                type="number"
                min={100}
                dir="ltr"
                value={designMwh}
                onChange={(e) => setDesignMwh(e.target.value)}
                placeholder="52400"
                className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:outline-none focus:border-[#102A5C] dark:focus:border-zinc-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                {language === 'fa' ? 'حداکثر شارژ فعلی (Full mWh)' : 'Full Charge Capacity (mWh)'}
              </label>
              <input
                type="number"
                min={100}
                dir="ltr"
                value={fullChargeMwh}
                onChange={(e) => setFullChargeMwh(e.target.value)}
                placeholder="46800"
                className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:outline-none focus:border-[#102A5C] dark:focus:border-zinc-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                {language === 'fa' ? 'تعداد چرخه (Cycle Count)' : 'Cycle Count (optional)'}
              </label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={cycleCountInput}
                onChange={(e) => setCycleCountInput(e.target.value)}
                placeholder="185"
                className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:outline-none focus:border-[#102A5C] dark:focus:border-zinc-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                {language === 'fa' ? 'ولتاژ اسمی پک (V)' : 'Pack Nominal Voltage (V)'}
              </label>
              <select
                dir="ltr"
                value={nominalVoltage}
                onChange={(e) => setNominalVoltage(Number(e.target.value))}
                className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:outline-none focus:border-[#102A5C] dark:focus:border-zinc-500"
              >
                <option value={7.6}>7.6 V (2-Cell)</option>
                <option value={11.4}>11.4 V (3-Cell)</option>
                <option value={15.4}>15.4 V (4-Cell)</option>
              </select>
            </div>
          </div>

          {healthPct !== null && wearPct !== null && healthGrade ? (
            <div className="p-4 rounded-xl bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/15 dark:border-zinc-800 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    {language === 'fa' ? 'درصد سلامت باتری' : 'Battery Health'}
                  </p>
                  <p className="font-mono text-2xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                    {healthPct}%
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    {language === 'fa' ? 'میزان استهلاک (Wear Level)' : 'Capacity Wear Loss'}
                  </p>
                  <p className="font-mono text-2xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                    {wearPct}%
                  </p>
                </div>
                <div className="flex flex-col justify-center items-start">
                  <span
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${healthGrade.tone}`}
                  >
                    {healthGrade.label}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-blue-900/10 dark:border-zinc-800 text-xs text-slate-600 dark:text-zinc-300">
                <span>
                  {hasCycleCount
                    ? language === 'fa'
                      ? `تعداد چرخه ثبت‌شده: ${formatNumber(cycleNum)} (باتری‌های لیتیومی معمولاً پس از ۵۰۰ تا ۸۰۰ چرخه افت محسوس دارند).`
                      : `Logged cycle count: ${formatNumber(cycleNum)} (Li-Ion packs typically retain 80% through 500–800 cycles).`
                    : language === 'fa'
                      ? 'برای افزایش عمر باتری، شارژ روزانه را بین ۲۰٪ تا ۸۰٪ نگه دارید و از گرمای زیاد پرهیز کنید.'
                      : 'Tip: Keeping daily charge between 20% and 80% and avoiding high heat slows chemical wear.'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onDraftInAssistant(
                      `Analyze my laptop battery health: Design Capacity=${designNum} mWh, Full Charge Capacity=${fullNum} mWh (${healthPct}% health, ${wearPct}% wear)${
                        cycleCountInput.trim() ? `, Cycle Count=${cycleNum}` : ''
                      }. Give me calibration and longevity recommendations.`
                    )
                  }
                  className="inline-flex items-center gap-1.5 font-semibold text-[#102A5C] dark:text-zinc-300 hover:underline shrink-0 whitespace-nowrap"
                >
                  <span>{language === 'fa' ? 'تحلیل عمیق با دستیار' : 'Analyze with Assistant'}</span>
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </section>

        {/* Efficient Properties & Power Optimization Matrix */}
        <section className="p-5 sm:p-6 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-medium text-[#1E3A8A]/80 dark:text-zinc-400">
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{language === 'fa' ? 'شاخص‌های راندمان و بهره‌وری' : 'Energy Efficiency Matrix'}</span>
              </div>
              <h3 className="font-display text-base sm:text-lg font-semibold text-[#0B1B3B] dark:text-zinc-100">
                {language === 'fa'
                  ? 'ویژگی‌های بهره‌وری و راندمان باتری (Efficient Properties)'
                  : 'Efficient Battery Properties & Runtime Intelligence'}
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
              {hasFullCharge
                ? `${Math.round((fullNum / 1000) * 100) / 100} Wh pack`
                : language === 'fa'
                  ? 'پیش‌فرض ۵۰ Wh (برای دقت ظرفیت mWh را وارد کنید)'
                  : '50 Wh baseline (enter mWh above for exact pack)'}
            </span>
          </div>

          {/* 8 Crisp Laboratory Telemetry Readouts */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-blue-900/10 dark:bg-zinc-500/20 rounded-xl overflow-hidden border border-blue-900/15 dark:border-zinc-800">
            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'انرژی ذخیره فعلی' : 'Stored Energy'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {storedWh !== null ? storedWh : '—'}{' '}
                <span className="text-xs font-normal text-slate-500">Wh</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                {liveLevel !== null
                  ? language === 'fa'
                    ? `در شارژ ${liveLevel}٪`
                    : `At ${liveLevel}% live charge`
                  : language === 'fa'
                    ? 'بر مبنای مرجع ۸۰٪'
                    : 'At 80% reference'}
              </p>
            </div>

            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'ظرفیت ازدست‌رفته' : 'Degraded Energy'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {lostMwh !== null ? formatNumber(lostMwh) : '—'}{' '}
                <span className="text-xs font-normal text-slate-500">mWh</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                {lostMwh !== null
                  ? `${Math.round((lostMwh / 1000) * 100) / 100} Wh ${language === 'fa' ? 'افت کارخانه' : 'below factory'}`
                  : language === 'fa'
                    ? 'نیاز به مقدار Design و Full'
                    : 'Enter Design & Full'}
              </p>
            </div>

            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'بازه بهینه ۲۰٪ تا ۸۰٪' : 'Optimal 20–80% Window'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {optimalWindowMinWh !== null && optimalWindowMaxWh !== null
                  ? `${optimalWindowMinWh}–${optimalWindowMaxWh}`
                  : '10.0–40.0'}{' '}
                <span className="text-xs font-normal text-slate-500">Wh</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'کاهش استرس ولتاژ سلول' : 'Minimizes high-voltage wear'}
              </p>
            </div>

            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'معادل آمپرساعت' : 'Equivalent Charge'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {equivalentMah !== null ? formatNumber(equivalentMah) : '—'}{' '}
                <span className="text-xs font-normal text-slate-500">mAh</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                @ {nominalVoltage} V {language === 'fa' ? 'اسمی' : 'nominal'}
              </p>
            </div>

            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'ذخیره چرخه عمر' : 'Cycle Lifespan Reserve'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {remainingHealthyCycles !== null ? formatNumber(remainingHealthyCycles) : '—'}{' '}
                <span className="text-xs font-normal text-slate-500">cycles</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                {wearPer100Cycles !== null
                  ? `${wearPer100Cycles}% / 100 ${language === 'fa' ? 'چرخه' : 'cycles'}`
                  : language === 'fa'
                    ? 'استاندارد ۸۰۰ چرخه لیتیومی'
                    : 'Toward 800-cycle target'}
              </p>
            </div>

            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'مصرف لحظه‌ای (توان)' : 'Live Power Draw'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {estimatedLiveWatts !== null ? estimatedLiveWatts : '—'}{' '}
                <span className="text-xs font-normal text-slate-500">W</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                {primaryOsBattery?.powerNowW !== null && primaryOsBattery?.powerNowW !== undefined
                  ? 'OS sysfs power_now'
                  : language === 'fa'
                    ? 'تخمین از نرخ نشست'
                    : 'Derived from session rate'}
              </p>
            </div>

            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'ولتاژ و دمای ایمن' : 'Voltage & Thermal'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {primaryOsBattery?.voltageNowMv
                  ? `${Math.round((primaryOsBattery.voltageNowMv / 1000) * 100) / 100} V`
                  : `${nominalVoltage} V`}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                {primaryOsBattery?.tempC !== null && primaryOsBattery?.tempC !== undefined
                  ? `${primaryOsBattery.tempC} °C (OS)`
                  : language === 'fa'
                    ? 'بازه ایمن: ۱۵ تا ۳۵ درجه'
                    : 'Safe cell window: 15–35 °C'}
              </p>
            </div>

            <div className="p-4 bg-[#F8FAFD] dark:bg-[#18181B] space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'برآورد گزارش ویندوز' : 'Report Active Est.'}
              </p>
              <p className="font-mono text-xl font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                {parsedReport?.activeEstimateFull ?? formatHoursDecimal(fullRuntimeHours, language)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                {parsedReport?.activeEstimateDesign
                  ? `Factory: ${parsedReport.activeEstimateDesign}`
                  : `${language === 'fa' ? 'در توان' : 'At'} ${safeWatts} W`}
              </p>
            </div>
          </div>

          {/* Interactive Workload Power Efficiency Simulator */}
          <div className="p-4 rounded-xl bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/15 dark:border-zinc-800 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-[#102A5C] dark:text-zinc-300 shrink-0" aria-hidden="true" />
                <span className="text-xs sm:text-sm font-semibold text-[#0B1B3B] dark:text-white">
                  {language === 'fa'
                    ? 'شبیه‌ساز بازدهی بر اساس پروفیل مصرف (Wattage)'
                    : 'Workload Efficiency & Runtime Projector'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {WORKLOAD_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setWorkloadWatts(preset.watts)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      workloadWatts === preset.watts
                        ? 'bg-[#102A5C] text-white border-[#102A5C] dark:bg-zinc-600 dark:border-zinc-500'
                        : 'bg-white dark:bg-[#1E1E22] text-slate-700 dark:text-zinc-300 border-blue-900/15 dark:border-zinc-800 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]'
                    }`}
                  >
                    {language === 'fa' ? preset.labelFa : preset.labelEn} · {preset.watts}W
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-zinc-300">
                  <span>{language === 'fa' ? 'توان مصرفی سیستم' : 'Average System Draw'}</span>
                  <span className="font-mono font-semibold tabular-nums">{safeWatts} W</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={65}
                  step={1}
                  value={safeWatts}
                  onChange={(e) => setWorkloadWatts(Number(e.target.value))}
                  aria-label="Average System Draw Watts"
                  className="w-full accent-[#102A5C] dark:accent-zinc-400 cursor-pointer"
                />
              </div>

              <div className="p-3 rounded-lg bg-white dark:bg-[#1E1E22] border border-blue-900/10 dark:border-zinc-800">
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {language === 'fa' ? 'دوام در شارژ ۱۰۰٪' : 'Projected Full-Charge Runtime'}
                </p>
                <p className="font-mono text-lg font-bold tabular-nums text-[#0B1B3B] dark:text-white">
                  {formatHoursDecimal(fullRuntimeHours, language)}
                </p>
              </div>

              <div className="p-3 rounded-lg bg-white dark:bg-[#1E1E22] border border-blue-900/10 dark:border-zinc-800">
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {liveLevel !== null
                    ? language === 'fa'
                      ? `دوام باقی‌مانده (${liveLevel}٪ فعلی)`
                      : `Projected Left (${liveLevel}% Live)`
                    : language === 'fa'
                      ? 'دوام در سطح ۸۰٪ بهینه'
                      : 'Projected at 80% Optimal'}
                </p>
                <p className="font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {formatHoursDecimal(currentRuntimeHours, language)}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 pt-2 border-t border-blue-900/10 dark:border-zinc-800 text-xs text-slate-600 dark:text-zinc-300">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                {language === 'fa'
                  ? `کاهش مصرف از ۲۰ وات به ۶ وات (حالت Eco + نرخ تازه‌سازی ۶۰ هرتز + نور صفحه ۵۰٪) حدود ${formatHoursDecimal(ecoGainHours, language)} شارژدهی بیشتری در هر چرخه ایجاد می‌کند.`
                  : `Dropping draw from 20W to 6W (Eco mode, 60Hz refresh rate, ~50% brightness) gains approximately +${formatHoursDecimal(ecoGainHours, language)} of extra runtime per full charge.`}
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
