import {
  ArrowDown,
  ArrowUp,
  Combine,
  Download,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Loader2,
  Presentation,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useLanguage } from '../../i18n/languageContext';
import { resilientFetchJson } from '../../services/apiClient';
import {
  writeComputerBinaryFile,
  type ComputerFolderMount,
} from '../../lib/platform/computerFiles';

interface OfficeStudioViewProps {
  computerMounts: ComputerFolderMount[];
  onRefreshMounts: () => Promise<void>;
  onLogActivity: (entry: {
    category: 'files' | 'system';
    title: string;
    details?: string;
    status: 'success' | 'warning' | 'error';
  }) => void;
}

type StudioTab = 'create' | 'convert';
type OfficeFormat = 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'csv' | 'md';
type OfficeConversionTarget = 'merge_pdf' | 'to_pdf' | 'to_docx' | 'to_xlsx' | 'to_pptx';

interface StagedUploadFile {
  id: string;
  name: string;
  size: number;
  base64Data: string;
}

interface GeneratedArtifactItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  base64Data: string;
  summary?: string;
  usedAi?: boolean;
  createdAt: string;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function triggerBase64Download(filename: string, mimeType: string, base64Data: string): void {
  const bytes = base64ToUint8Array(base64Data);
  const bufferCopy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(bufferCopy).set(bytes);
  const blob = new Blob([bufferCopy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx !== -1 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function OfficeStudioView({
  computerMounts,
  onRefreshMounts,
  onLogActivity,
}: OfficeStudioViewProps) {
  const { language, formatNumber } = useLanguage();
  const [activeTab, setActiveTab] = useState<StudioTab>('create');

  const grantedMounts = computerMounts.filter((m) => m.permission === 'granted');

  // Create state
  const [format, setFormat] = useState<OfficeFormat>('docx');
  const [docTitle, setDocTitle] = useState('');
  const [docPrompt, setDocPrompt] = useState('');
  const [useAiAgent, setUseAiAgent] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Merge & Convert state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [stagedFiles, setStagedFiles] = useState<StagedUploadFile[]>([]);
  const [operation, setOperation] = useState<OfficeConversionTarget>('merge_pdf');
  const [outputName, setOutputName] = useState('');
  const [isConverting, setIsConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);

  // Recent outputs
  const [artifacts, setArtifacts] = useState<GeneratedArtifactItem[]>([]);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const formatOptions: Array<{
    id: OfficeFormat;
    label: string;
    ext: string;
    icon: typeof FileText;
  }> = [
    { id: 'docx', label: language === 'fa' ? 'سند ورد' : 'Word Document', ext: '.docx', icon: FileText },
    { id: 'xlsx', label: language === 'fa' ? 'جدول اکسل' : 'Excel Workbook', ext: '.xlsx', icon: FileSpreadsheet },
    { id: 'pptx', label: language === 'fa' ? 'اسلاید پاورپوینت' : 'PowerPoint Deck', ext: '.pptx', icon: Presentation },
    { id: 'pdf', label: language === 'fa' ? 'فایل PDF' : 'PDF Document', ext: '.pdf', icon: FileText },
    { id: 'csv', label: 'CSV Table', ext: '.csv', icon: FileSpreadsheet },
    { id: 'md', label: 'Markdown', ext: '.md', icon: FileText },
  ];

  const conversionOptions: Array<{
    id: OfficeConversionTarget;
    labelEn: string;
    labelFa: string;
  }> = [
    {
      id: 'merge_pdf',
      labelEn: 'Merge PDF + PDF into Single PDF',
      labelFa: 'ادغام چند فایل PDF در یک PDF واحد',
    },
    {
      id: 'to_pdf',
      labelEn: 'Convert / Merge to PDF (Word, Excel, PPTX, Images, Text -> PDF)',
      labelFa: 'تبدیل و ادغام به PDF (ورد، اکسل، پاورپوینت، عکس -> PDF)',
    },
    {
      id: 'to_docx',
      labelEn: 'Convert / Merge to Word .docx (PDF, Excel, PPTX, Text -> Word)',
      labelFa: 'تبدیل و ادغام به ورد .docx (PDF، اکسل، پاورپوینت -> Word)',
    },
    {
      id: 'to_xlsx',
      labelEn: 'Convert / Merge to Excel .xlsx (PDF, Word, PPTX, CSV -> Excel)',
      labelFa: 'تبدیل و ادغام به اکسل .xlsx (PDF، ورد، پاورپوینت -> Excel)',
    },
    {
      id: 'to_pptx',
      labelEn: 'Convert to PowerPoint .pptx (PDF, Word, Excel, Text -> Slides)',
      labelFa: 'تبدیل به پاورپوینت .pptx (PDF، ورد، اکسل -> اسلاید)',
    },
  ];

  const starterPresets: Array<{
    labelEn: string;
    labelFa: string;
    format: OfficeFormat;
    title: string;
    prompt: string;
  }> = [
    {
      labelEn: 'Sales Excel Sheet',
      labelFa: 'گزارش فروش اکسل',
      format: 'xlsx',
      title: 'Quarterly Sales Tracker',
      prompt: 'Create a Q1-Q4 regional sales and profit tracking workbook with product categories, revenue, cost, and summary notes.',
    },
    {
      labelEn: 'Startup Pitch PPTX',
      labelFa: 'ارائه استارتاپ پاورپوینت',
      format: 'pptx',
      title: 'Product Launch Deck',
      prompt: 'Create a 6-slide presentation covering Problem, Solution, Market Opportunity, Architecture, Roadmap, and Financial Goals.',
    },
    {
      labelEn: 'Proposal Word DOCX',
      labelFa: 'پروپوزال رسمی ورد',
      format: 'docx',
      title: 'Project Implementation Proposal',
      prompt: 'Write a structured project proposal with Executive Summary, Scope of Work, Deliverables Table, Timeline, and Next Steps.',
    },
    {
      labelEn: 'Executive Brief PDF',
      labelFa: 'خلاصه مدیریتی PDF',
      format: 'pdf',
      title: 'Executive Operations Brief',
      prompt: 'Prepare a clean one-page executive briefing PDF with key metrics, milestones, risks, and recommendations.',
    },
  ];

  const pushArtifact = (raw: {
    filename: string;
    mimeType: string;
    sizeBytes: number;
    base64Data: string;
    summary?: string;
    usedAi?: boolean;
  }) => {
    const item: GeneratedArtifactItem = {
      id: `art-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      filename: raw.filename,
      mimeType: raw.mimeType,
      sizeBytes: raw.sizeBytes,
      base64Data: raw.base64Data,
      summary: raw.summary,
      usedAi: raw.usedAi,
      createdAt: new Date().toISOString(),
    };
    setArtifacts((prev) => [item, ...prev].slice(0, 12));
    triggerBase64Download(item.filename, item.mimeType, item.base64Data);
  };

  const handleGenerateOffice = async (e: FormEvent) => {
    e.preventDefault();
    if ((!docPrompt.trim() && !docTitle.trim()) || isCreating) return;
    setIsCreating(true);
    setCreateError(null);
    setSavedNotice(null);
    try {
      const payload = await resilientFetchJson<
        Omit<GeneratedArtifactItem, 'id' | 'createdAt'> & { error?: { message?: string } }
      >(
        '/api/office/generate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            format,
            title: docTitle.trim() || undefined,
            prompt: useAiAgent ? docPrompt.trim() || docTitle.trim() : undefined,
            content: !useAiAgent ? docPrompt.trim() : undefined,
            useAi: useAiAgent,
            language,
          }),
        },
        { retries: 1, timeoutMs: 65000 }
      );
      if (!payload?.base64Data) {
        throw new Error(payload?.error?.message || 'Generation failed.');
      }
      pushArtifact(payload);
      onLogActivity({
        category: 'files',
        title: `Created ${format.toUpperCase()} file: ${payload.filename}`,
        details: formatBytes(payload.sizeBytes ?? 0),
        status: 'success',
      });
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to generate file.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleUploadStageFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    setConvertError(null);
    try {
      const additions: StagedUploadFile[] = [];
      for (const file of Array.from(list)) {
        const base64Data = await readFileAsBase64(file);
        additions.push({
          id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          size: file.size,
          base64Data,
        });
      }
      setStagedFiles((prev) => [...prev, ...additions].slice(0, 20));
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : 'Unable to read selected file.');
    } finally {
      e.target.value = '';
    }
  };

  const moveStagedFile = (index: number, delta: -1 | 1) => {
    setStagedFiles((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const handleConvertAndMerge = async (e: FormEvent) => {
    e.preventDefault();
    if (stagedFiles.length === 0 || isConverting) return;
    setIsConverting(true);
    setConvertError(null);
    setSavedNotice(null);
    try {
      const payload = await resilientFetchJson<
        Omit<GeneratedArtifactItem, 'id' | 'createdAt'> & { error?: { message?: string } }
      >(
        '/api/office/convert-merge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            operation,
            title: outputName.trim() || undefined,
            files: stagedFiles.map((f) => ({ name: f.name, base64Data: f.base64Data })),
          }),
        },
        { retries: 3, timeoutMs: 45000 }
      );
      if (!payload?.base64Data) {
        throw new Error(payload?.error?.message || 'Conversion failed.');
      }
      pushArtifact(payload);
      onLogActivity({
        category: 'files',
        title: `Converted/Merged (${operation}): ${payload.filename}`,
        details: `${stagedFiles.length} input file(s)`,
        status: 'success',
      });
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : 'Unable to convert or merge files.');
    } finally {
      setIsConverting(false);
    }
  };

  const handleSaveArtifactToFolder = async (item: GeneratedArtifactItem) => {
    if (grantedMounts.length === 0) return;
    setSavedNotice(null);
    try {
      const dest = `${grantedMounts[0].name}/Office/${item.filename}`;
      const res = await writeComputerBinaryFile(
        computerMounts,
        dest,
        base64ToUint8Array(item.base64Data)
      );
      await onRefreshMounts();
      setSavedNotice(`Saved to ${res.path}`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to save to folder.');
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFD] dark:bg-[#18181B] px-4 lg:px-8 py-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <section className="space-y-2">
          <p className="text-xs font-medium text-[#1E3A8A]/80 dark:text-zinc-400">
            {language === 'fa' ? 'تولید، تبدیل و ادغام اسناد اداری' : 'Document Creation & Format Studio'}
          </p>
          <h2 className="font-display text-2xl lg:text-3xl font-semibold tracking-tight text-[#0B1B3B] dark:text-zinc-100">
            {language === 'fa' ? 'استودیوی Word، Excel، PowerPoint و PDF' : 'Office & PDF Studio'}
          </h2>
          <p className="text-sm lg:text-base text-slate-600 dark:text-zinc-300 max-w-2xl leading-relaxed">
            {language === 'fa'
              ? 'ساخت سریع فایل‌های کامل Word، Excel، PowerPoint و PDF با کمک ایجنت، و ادغام یا تبدیل دوطرفه فایل‌ها (PDF به Word، Excel به PDF، ادغام PDF و ...).'
              : 'Create complete Word, Excel, PowerPoint, and PDF documents simply with the agent, or merge and convert files across PDF, Word, Excel, PowerPoint, and images.'}
          </p>
        </section>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#EAF0FA] dark:bg-[#27272B] border border-blue-900/10 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setActiveTab('create')}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'create'
                ? 'bg-white dark:bg-[#1E1E22] text-[#0B1B3B] dark:text-zinc-100 shadow-2xs'
                : 'text-slate-600 dark:text-zinc-300 hover:text-[#0B1B3B] dark:hover:text-white'
            }`}
          >
            {language === 'fa' ? 'ساخت فایل (Word / Excel / PPT / PDF)' : 'Create Document'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('convert')}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'convert'
                ? 'bg-white dark:bg-[#1E1E22] text-[#0B1B3B] dark:text-zinc-100 shadow-2xs'
                : 'text-slate-600 dark:text-zinc-300 hover:text-[#0B1B3B] dark:hover:text-white'
            }`}
          >
            {language === 'fa' ? 'ادغام و تبدیل فرمت‌ها' : 'Merge & Convert Files'}
          </button>
        </div>

        {activeTab === 'create' ? (
          <form
            onSubmit={(e) => void handleGenerateOffice(e)}
            className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-5"
          >
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#0B1B3B] dark:text-zinc-200">
                {language === 'fa' ? '۱. انتخاب نوع فایل' : '1. Choose Output Format'}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {formatOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = format === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFormat(opt.id)}
                      className={`p-3 rounded-lg border text-start transition-colors space-y-1 ${
                        active
                          ? 'bg-[#102A5C] dark:bg-zinc-600 text-white border-[#102A5C] dark:border-zinc-500'
                          : 'bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-200 border-blue-900/15 dark:border-zinc-800 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="font-mono text-[11px] opacity-85">{opt.ext}</span>
                      </div>
                      <p className="text-xs font-medium truncate">{opt.label}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                {language === 'fa' ? 'نمونه آماده:' : 'Quick starters:'}
              </span>
              {starterPresets.map((preset) => (
                <button
                  key={preset.title}
                  type="button"
                  onClick={() => {
                    setFormat(preset.format);
                    setDocTitle(preset.title);
                    setDocPrompt(preset.prompt);
                    setUseAiAgent(true);
                  }}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]"
                >
                  {language === 'fa' ? preset.labelFa : preset.labelEn}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                  {language === 'fa' ? '۲. عنوان فایل (اختیاری)' : '2. Document Title (optional)'}
                </label>
                <input
                  type="text"
                  dir="auto"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder={
                    language === 'fa'
                      ? 'مثلاً: گزارش ماهانه پروژه یا جدول فروش'
                      : 'e.g. Monthly Project Report or Sales Budget'
                  }
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                    {language === 'fa'
                      ? '۳. موضوع یا متن محتوا را بنویسید'
                      : '3. Describe What You Want or Paste Content'}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#102A5C] dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useAiAgent}
                      onChange={(e) => setUseAiAgent(e.target.checked)}
                      className="rounded border-blue-900/30 text-[#102A5C]"
                    />
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {language === 'fa'
                        ? 'تکمیل و ساختاردهی هوشمند با ایجنت'
                        : 'Generate Full Structure with AI Agent'}
                    </span>
                  </label>
                </div>
                <textarea
                  rows={5}
                  dir="auto"
                  value={docPrompt}
                  onChange={(e) => setDocPrompt(e.target.value)}
                  placeholder={
                    useAiAgent
                      ? language === 'fa'
                        ? 'مثال: یک ارائه پاورپوینت ۶ اسلایدی درباره استراتژی بازاریابی دیجیتال همراه با جدول هزینه در اکسل بساز...'
                        : 'Example: Create a clean 6-slide presentation on renewable energy trends with market data and takeaways...'
                      : language === 'fa'
                        ? 'متن یا سطرهای جدول خود را مستقیم اینجا وارد کنید...'
                        : 'Paste raw text, headings, or comma-separated rows directly...'
                  }
                  className="w-full p-3.5 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            {createError ? (
              <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs text-red-800 dark:text-red-200">
                {createError}
              </div>
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={(!docPrompt.trim() && !docTitle.trim()) || isCreating}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:opacity-50 rounded-lg transition-colors"
              >
                {isCreating ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {isCreating
                    ? language === 'fa'
                      ? 'در حال ساخت فایل...'
                      : 'Building File...'
                    : language === 'fa'
                      ? 'ساخت و دانلود فایل'
                      : 'Create & Download File'}
                </span>
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={(e) => void handleConvertAndMerge(e)}
            className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-5"
          >
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#0B1B3B] dark:text-zinc-200">
                {language === 'fa' ? '۱. انتخاب عملیات ادغام یا تبدیل' : '1. Choose Merge or Conversion Mode'}
              </label>
              <select
                value={operation}
                onChange={(e) => setOperation(e.target.value as OfficeConversionTarget)}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
              >
                {conversionOptions.map((opt) => (
                  <option key={opt.id} value={opt.id} className="bg-white dark:bg-[#1E1E22]">
                    {language === 'fa' ? opt.labelFa : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-[#0B1B3B] dark:text-zinc-200">
                  {language === 'fa'
                    ? '۲. انتخاب فایل‌ها (PDF، Word، Excel، PPTX، عکس یا متن)'
                    : '2. Add Input Files (PDF, Word, Excel, PPTX, Images, TXT)'}
                </label>
                {stagedFiles.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStagedFiles([])}
                    className="text-xs text-red-700 dark:text-red-300 hover:underline"
                  >
                    {language === 'fa' ? 'پاک کردن همه' : 'Clear all'}
                  </button>
                ) : null}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.xlsx,.xls,.csv,.pptx,.txt,.md,.png,.jpg,.jpeg,.webp"
                onChange={(e) => void handleUploadStageFiles(e)}
                className="hidden"
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full p-6 rounded-xl border-2 border-dashed border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]/70 transition-colors flex flex-col items-center justify-center gap-2 text-center"
              >
                <Upload className="h-6 w-6 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
                <span className="text-sm font-medium text-[#0B1B3B] dark:text-zinc-100">
                  {language === 'fa'
                    ? 'برای افزودن یک یا چند فایل کلیک کنید'
                    : 'Click to select one or more files to merge or convert'}
                </span>
                <span className="text-xs text-slate-500 dark:text-zinc-400">
                  .pdf · .docx · .xlsx · .pptx · .csv · .png · .jpg · .txt
                </span>
              </button>

              {stagedFiles.length > 0 ? (
                <ul className="divide-y divide-blue-950/10 dark:divide-zinc-800 border border-blue-900/15 dark:border-zinc-800 rounded-xl overflow-hidden bg-[#F8FAFD] dark:bg-[#18181B]">
                  {stagedFiles.map((file, idx) => (
                    <li
                      key={file.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="font-mono text-slate-400 dark:text-zinc-500 shrink-0">
                          {idx + 1}.
                        </span>
                        <span className="font-mono font-medium text-[#0B1B3B] dark:text-zinc-100 truncate">
                          {file.name}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-zinc-400 shrink-0">
                          ({formatBytes(file.size)})
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveStagedFile(idx, -1)}
                          aria-label="Move up"
                          className="p-1.5 rounded text-slate-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-[#27272B] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === stagedFiles.length - 1}
                          onClick={() => moveStagedFile(idx, 1)}
                          aria-label="Move down"
                          className="p-1.5 rounded text-slate-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-[#27272B] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedFiles((prev) => prev.filter((item) => item.id !== file.id))
                          }
                          aria-label="Remove file"
                          className="p-1.5 rounded text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-3">
              <div className="flex-1 space-y-1.5">
                <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                  {language === 'fa' ? 'نام فایل خروجی (اختیاری)' : 'Output Name (optional)'}
                </label>
                <input
                  type="text"
                  dir="auto"
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  placeholder="merged-output"
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={stagedFiles.length === 0 || isConverting}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {isConverting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Combine className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {isConverting
                    ? language === 'fa'
                      ? 'در حال تبدیل و ادغام...'
                      : 'Processing...'
                    : language === 'fa'
                      ? 'تبدیل / ادغام و دانلود'
                      : 'Convert / Merge & Download'}
                </span>
              </button>
            </div>

            {convertError ? (
              <div className="p-3.5 rounded-lg border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs text-red-800 dark:text-red-200">
                {convertError}
              </div>
            ) : null}
          </form>
        )}

        {savedNotice ? (
          <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/45 text-xs font-medium text-emerald-900 dark:text-emerald-200">
            {savedNotice}
          </div>
        ) : null}

        {artifacts.length > 0 ? (
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#1E3A8A]/80 dark:text-zinc-400">
              {language === 'fa' ? 'فایل‌های ساخته یا تبدیل‌شده اخیر' : 'Recent Created & Converted Files'} (
              {formatNumber(artifacts.length)})
            </h3>
            <ul className="divide-y divide-blue-950/10 dark:divide-zinc-800 border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] rounded-xl overflow-hidden">
              {artifacts.map((item) => (
                <li
                  key={item.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-[#0B1B3B] dark:text-zinc-100 truncate">
                        {item.filename}
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                        {formatBytes(item.sizeBytes)}
                      </span>
                      {item.usedAi ? (
                        <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-[#EAF0FA] dark:bg-[#27272B] text-[#102A5C] dark:text-zinc-200">
                          AI
                        </span>
                      ) : null}
                    </div>
                    {item.summary ? (
                      <p className="text-xs text-slate-600 dark:text-zinc-300 truncate">
                        {item.summary}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        triggerBase64Download(item.filename, item.mimeType, item.base64Data)
                      }
                      className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg bg-[#102A5C] dark:bg-zinc-600 text-white hover:bg-[#0B1D42] dark:hover:bg-zinc-500"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{language === 'fa' ? 'دانلود مجدد' : 'Download'}</span>
                    </button>
                    {grantedMounts.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => void handleSaveArtifactToFolder(item)}
                        className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border border-blue-900/20 dark:border-zinc-700 text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]"
                      >
                        <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{language === 'fa' ? 'ذخیره در پوشه' : 'Save to Folder'}</span>
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
