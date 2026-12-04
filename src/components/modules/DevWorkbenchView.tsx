import JSZip from 'jszip';
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Database,
  Download,
  FileCode2,
  Folder,
  FolderPlus,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useLanguage } from '../../i18n/languageContext';
import { resilientFetchJson } from '../../services/apiClient';
import {
  inspectGitRepository,
  listComputerDirectory,
  readComputerFile,
  writeComputerFile,
  type ComputerEntryInfo,
  type ComputerFolderMount,
} from '../../lib/platform/computerFiles';
import type { DataTableSchema } from '../../types/assistant';

interface DevWorkbenchViewProps {
  computerMounts: ComputerFolderMount[];
  onRefreshMounts: () => Promise<void>;
  dataTables: DataTableSchema[];
  onCreateDataTable: (name: string, columns: string[]) => DataTableSchema;
  onInsertTableRow: (tableId: string, row: Record<string, string>) => void;
  onDeleteTableRow: (tableId: string, rowIdx: number) => void;
  onDeleteDataTable: (tableId: string) => void;
  onDraftInAssistant: (prompt: string) => void;
  onLogActivity: (entry: {
    category: 'system' | 'files';
    title: string;
    details?: string;
    status: 'success' | 'warning' | 'error';
  }) => void;
}

type WorkbenchTab = 'scaffold' | 'code' | 'git' | 'tables';

type ProjectStack =
  | 'react-js'
  | 'react-vite-ts'
  | 'nextjs'
  | 'vue-vite'
  | 'node-express'
  | 'python-fastapi'
  | 'python-cli'
  | 'static-web';

interface GeneratedProjectFile {
  path: string;
  content: string;
}

interface GeneratedProjectResult {
  projectName: string;
  stack: ProjectStack;
  files: GeneratedProjectFile[];
  summary: string;
  usedAi: boolean;
  model?: string;
}

const STACK_OPTIONS: Array<{ id: ProjectStack; labelEn: string; labelFa: string; badge: string }> = [
  { id: 'react-js', labelEn: 'React + Vite (JSX / CSS / JS)', labelFa: 'ری‌اکت + Vite (JSX / CSS / JS)', badge: 'JSX' },
  { id: 'react-vite-ts', labelEn: 'React + Vite + TypeScript', labelFa: 'ری‌اکت + Vite + تایپ‌اسکریپت', badge: 'TSX' },
  { id: 'nextjs', labelEn: 'Next.js App Router', labelFa: 'نکست‌جی‌اس (Next.js)', badge: 'NEXT' },
  { id: 'vue-vite', labelEn: 'Vue 3 + Vite', labelFa: 'ویو ۳ + Vite', badge: 'VUE' },
  { id: 'node-express', labelEn: 'Node.js + Express + TS', labelFa: 'نود + اکسپرس + TS', badge: 'API' },
  { id: 'python-fastapi', labelEn: 'Python + FastAPI', labelFa: 'پایتون + FastAPI', badge: 'PY' },
  { id: 'python-cli', labelEn: 'Python CLI Starter', labelFa: 'پایتون CLI', badge: 'CLI' },
  { id: 'static-web', labelEn: 'HTML5 / CSS3 / JS Web', labelFa: 'وب ساده HTML / CSS / JS', badge: 'WEB' },
];

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function DevWorkbenchView({
  computerMounts,
  onRefreshMounts,
  dataTables,
  onCreateDataTable,
  onInsertTableRow,
  onDeleteTableRow,
  onDeleteDataTable,
  onDraftInAssistant,
  onLogActivity,
}: DevWorkbenchViewProps) {
  const { t, language, formatNumber } = useLanguage();
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('scaffold');

  const grantedMounts = computerMounts.filter((m) => m.permission === 'granted');

  // Code Helper state
  const [codeFiles, setCodeFiles] = useState<ComputerEntryInfo[]>([]);
  const [selectedCodePath, setSelectedCodePath] = useState('');
  const [codeSnippet, setCodeSnippet] = useState('');
  const [codeStatus, setCodeStatus] = useState<string | null>(null);

  // Git Inspector state
  const [gitSubPath, setGitSubPath] = useState('');
  const [gitInfo, setGitInfo] = useState<Record<string, unknown> | null>(null);
  const [gitError, setGitError] = useState<string | null>(null);

  // Upgraded VS Code Project Builder state
  const [projectName, setProjectName] = useState('my-react-app');
  const [projectStack, setProjectStack] = useState<ProjectStack>('react-js');
  const [projectPrompt, setProjectPrompt] = useState('');
  const [useAiBuilder, setUseAiBuilder] = useState(false);
  const [projectFolder, setProjectFolder] = useState('');
  const [buildingProject, setBuildingProject] = useState(false);
  const [writingToDisk, setWritingToDisk] = useState(false);
  const [builtProject, setBuiltProject] = useState<GeneratedProjectResult | null>(null);
  const [selectedBuilderFile, setSelectedBuilderFile] = useState<string>('');
  const [copiedFile, setCopiedFile] = useState(false);
  const [writtenPaths, setWrittenPaths] = useState<string[] | null>(null);
  const [scaffoldError, setScaffoldError] = useState<string | null>(null);

  // Database Tables state
  const [newTableName, setNewTableName] = useState('');
  const [newTableColumns, setNewTableColumns] = useState('');
  const [rowDrafts, setRowDrafts] = useState<Record<string, Record<string, string>>>({});
  const [tableFilters, setTableFilters] = useState<Record<string, string>>({});

  const loadFolderCodeFiles = async () => {
    setCodeStatus(null);
    try {
      const listing = await listComputerDirectory(computerMounts, '', true, 3);
      setCodeFiles(listing.entries.filter((e) => e.kind === 'file').slice(0, 60));
    } catch (err) {
      setCodeStatus(err instanceof Error ? err.message : t.files.fileActionError);
    }
  };

  const openCodeFile = async (filePath: string) => {
    setCodeStatus(null);
    try {
      const res = await readComputerFile(computerMounts, filePath);
      setSelectedCodePath(res.path);
      setCodeSnippet(res.content);
    } catch (err) {
      setCodeStatus(err instanceof Error ? err.message : t.files.fileActionError);
    }
  };

  const saveCodeFile = async () => {
    if (!selectedCodePath) return;
    setCodeStatus(null);
    try {
      await writeComputerFile(computerMounts, selectedCodePath, codeSnippet, 'overwrite');
      setCodeStatus(`Saved ${selectedCodePath}`);
    } catch (err) {
      setCodeStatus(err instanceof Error ? err.message : t.files.fileActionError);
    }
  };

  const handleInspectGit = async (e: FormEvent) => {
    e.preventDefault();
    setGitError(null);
    try {
      const info = await inspectGitRepository(computerMounts, gitSubPath.trim());
      setGitInfo(info);
      onLogActivity({
        category: 'system',
        title: `Git metadata inspected: ${gitSubPath.trim() || 'Root'}`,
        status: info.isGitRepo ? 'success' : 'warning',
      });
    } catch (err) {
      setGitError(err instanceof Error ? err.message : 'Unable to inspect .git metadata.');
    }
  };

  const handleBuildProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectName.trim() || buildingProject) return;
    setBuildingProject(true);
    setScaffoldError(null);
    setWrittenPaths(null);
    try {
      const payload = await resilientFetchJson<GeneratedProjectResult & { error?: { message?: string } }>(
        '/api/workbench/generate-project',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectName: projectName.trim(),
            stack: projectStack,
            prompt: projectPrompt.trim(),
            useAi: useAiBuilder && Boolean(projectPrompt.trim()),
          }),
        },
        { retries: 1, timeoutMs: 65000 }
      );
      if (!payload || !Array.isArray(payload.files)) {
        throw new Error(payload?.error?.message || 'Project generation failed.');
      }
      const result = payload as GeneratedProjectResult;
      setBuiltProject(result);
      const preferredFile =
        result.files.find((f) => f.path.includes('src/App.'))?.path ??
        result.files.find((f) => f.path.startsWith('src/'))?.path ??
        result.files[0]?.path ??
        '';
      setSelectedBuilderFile(preferredFile);
      onLogActivity({
        category: 'files',
        title: `Built ${result.stack} project: ${result.projectName}`,
        details: `${result.files.length} files${result.usedAi ? ' (AI)' : ''}`,
        status: 'success',
      });
    } catch (err) {
      setScaffoldError(
        err instanceof Error ? err.message : 'Unable to generate coding project.'
      );
    } finally {
      setBuildingProject(false);
    }
  };

  const updateBuiltFileContent = (filePath: string, nextContent: string) => {
    setBuiltProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        files: prev.files.map((f) =>
          f.path === filePath ? { ...f, content: nextContent } : f
        ),
      };
    });
  };

  const handleDownloadProjectZip = async () => {
    if (!builtProject) return;
    const zip = new JSZip();
    const rootFolder = zip.folder(builtProject.projectName);
    for (const file of builtProject.files) {
      (rootFolder ?? zip).file(file.path, file.content);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${builtProject.projectName}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    onLogActivity({
      category: 'files',
      title: `Downloaded project archive: ${builtProject.projectName}.zip`,
      details: `${builtProject.files.length} files`,
      status: 'success',
    });
  };

  const handleWriteProjectToFolder = async () => {
    if (!builtProject || grantedMounts.length === 0 || writingToDisk) return;
    setWritingToDisk(true);
    setScaffoldError(null);
    try {
      const basePrefix = projectFolder.trim()
        ? `${projectFolder.trim().replace(/\/+$/, '')}/${builtProject.projectName}`
        : builtProject.projectName;
      const created: string[] = [];
      for (const file of builtProject.files) {
        const res = await writeComputerFile(
          computerMounts,
          `${basePrefix}/${file.path}`,
          file.content,
          'overwrite'
        );
        created.push(res.path);
      }
      setWrittenPaths(created);
      await onRefreshMounts();
      onLogActivity({
        category: 'files',
        title: `Wrote ${builtProject.projectName} to connected folder`,
        details: `${created.length} files`,
        status: 'success',
      });
    } catch (err) {
      setScaffoldError(
        err instanceof Error ? err.message : 'Unable to write project files to folder.'
      );
    } finally {
      setWritingToDisk(false);
    }
  };

  const handleCopyActiveFile = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedFile(true);
      window.setTimeout(() => setCopiedFile(false), 1600);
    } catch {
      // ignore clipboard error
    }
  };

  const groupedBuilderTree = useMemo(() => {
    if (!builtProject) return [];
    const groups = new Map<string, GeneratedProjectFile[]>();
    for (const file of builtProject.files) {
      const slashIdx = file.path.lastIndexOf('/');
      const dir = slashIdx === -1 ? '/' : file.path.slice(0, slashIdx);
      const list = groups.get(dir) ?? [];
      list.push(file);
      groups.set(dir, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [builtProject]);

  const activeBuilderFileObj =
    builtProject?.files.find((f) => f.path === selectedBuilderFile) ??
    builtProject?.files[0] ??
    null;

  const handleCreateTable = (e: FormEvent) => {
    e.preventDefault();
    if (!newTableName.trim() || !newTableColumns.trim()) return;
    const cols = newTableColumns
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cols.length === 0) return;
    onCreateDataTable(newTableName.trim(), cols);
    setNewTableName('');
    setNewTableColumns('');
  };

  const handleExportCsv = (table: DataTableSchema) => {
    const header = table.columns.map(escapeCsvCell).join(',');
    const lines = table.rows.map((r) =>
      table.columns.map((c) => escapeCsvCell(r[c] ?? '')).join(',')
    );
    const csv = [header, ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${table.name.toLowerCase().replace(/[^a-z0-9-_]+/gi, '_') || 'table'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const tabs: Array<{ id: WorkbenchTab; label: string }> = [
    { id: 'scaffold', label: t.workbench.tabScaffold },
    { id: 'code', label: t.workbench.tabCode },
    { id: 'git', label: t.workbench.tabGit },
    { id: 'tables', label: t.workbench.tabTables },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFD] dark:bg-[#18181B] px-4 lg:px-8 py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <section className="space-y-2">
          <p className="text-xs font-medium text-[#1E3A8A]/80 dark:text-zinc-400">
            {t.workbench.kicker}
          </p>
          <h2 className="font-display text-2xl lg:text-3xl font-semibold tracking-tight text-[#0B1B3B] dark:text-zinc-100">
            {t.workbench.title}
          </h2>
          <p className="text-sm lg:text-base text-slate-600 dark:text-zinc-300 max-w-2xl leading-relaxed">
            {t.workbench.subtitle}
          </p>
        </section>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#EAF0FA] dark:bg-[#27272B] border border-blue-900/10 dark:border-zinc-800">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-[#1E1E22] text-[#0B1B3B] dark:text-zinc-100 shadow-2xs'
                  : 'text-slate-600 dark:text-zinc-300 hover:text-[#0B1B3B] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'scaffold' ? (
          <section className="space-y-5">
            <form
              onSubmit={(e) => void handleBuildProject(e)}
              className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-4"
            >
              <div className="space-y-1">
                <h3 className="font-display text-base font-semibold text-[#0B1B3B] dark:text-zinc-100">
                  {language === 'fa'
                    ? 'ساخت پروژه کامل برنامه‌نویسی (آماده VS Code)'
                    : 'VS Code Coding Project Builder'}
                </h3>
                <p className="text-xs text-slate-600 dark:text-zinc-300">
                  {language === 'fa'
                    ? 'ساخت خودکار پوشه src، کامپوننت‌ها، فایل‌های JSX/CSS/JS، فایل package.json و پیکربندی کامل برای React و سایر استک‌ها — قابل دانلود با ZIP یا ذخیره مستقیم در پوشه کامپیوتر.'
                    : 'Generates complete project directories (src/, components/, package.json, Vite/config, JSX/CSS/JS or backend modules) ready for VS Code — download as ZIP or write directly to a mounted folder.'}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                    {language === 'fa' ? 'نام پروژه' : 'Project Name'}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="my-react-app"
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                    {language === 'fa' ? 'فریم‌ورک / زبان' : 'Stack & Framework'}
                  </label>
                  <select
                    value={projectStack}
                    onChange={(e) => setProjectStack(e.target.value as ProjectStack)}
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                  >
                    {STACK_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id} className="bg-white dark:bg-[#1E1E22]">
                        {language === 'fa' ? opt.labelFa : opt.labelEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                    {language === 'fa'
                      ? 'زیرپوشه مقصد در کامپیوتر (اختیاری)'
                      : 'Target Folder Path (optional)'}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={projectFolder}
                    onChange={(e) => setProjectFolder(e.target.value)}
                    placeholder={t.workbench.gitPathPlaceholder}
                    className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                    {language === 'fa'
                      ? 'توضیح امکانات پروژه (برای ساخت سفارشی با هوش مصنوعی)'
                      : 'Project Requirements / Features (optional — enables custom code generation)'}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#102A5C] dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useAiBuilder}
                      onChange={(e) => setUseAiBuilder(e.target.checked)}
                      className="rounded border-blue-900/30 text-[#102A5C]"
                    />
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {language === 'fa' ? 'تولید کد سفارشی با هوش مصنوعی' : 'Build Custom Code with AI'}
                    </span>
                  </label>
                </div>
                <textarea
                  rows={2}
                  dir="auto"
                  value={projectPrompt}
                  onChange={(e) => {
                    setProjectPrompt(e.target.value);
                    if (e.target.value.trim() && !useAiBuilder) {
                      setUseAiBuilder(true);
                    }
                  }}
                  placeholder={
                    language === 'fa'
                      ? 'مثال: یک داشبورد فروشگاهی React با سبد خرید، جستجو و تم تیره بساز'
                      : 'e.g. Build a React task & Kanban board with components, hooks, custom CSS, and dark mode'
                  }
                  className="w-full p-3 text-xs sm:text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {(['react-js', 'nextjs', 'node-express', 'python-fastapi'] as ProjectStack[]).map(
                    (quickStack) => (
                      <button
                        key={quickStack}
                        type="button"
                        onClick={() => setProjectStack(quickStack)}
                        className={`px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors ${
                          projectStack === quickStack
                            ? 'bg-[#102A5C] dark:bg-zinc-600 text-white border-[#102A5C] dark:border-zinc-500'
                            : 'bg-[#F8FAFD] dark:bg-[#18181B] text-slate-600 dark:text-zinc-300 border-blue-900/15 dark:border-zinc-800 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]'
                        }`}
                      >
                        {quickStack}
                      </button>
                    )
                  )}
                </div>

                <button
                  type="submit"
                  disabled={!projectName.trim() || buildingProject}
                  className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {buildingProject ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FolderPlus className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {buildingProject
                      ? language === 'fa'
                        ? 'در حال ساخت فایل‌ها...'
                        : 'Generating Project...'
                      : language === 'fa'
                        ? 'ساخت پروژه کامل'
                        : 'Build Project'}
                  </span>
                </button>
              </div>
            </form>

            {scaffoldError ? (
              <div className="p-4 rounded-xl border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs text-red-800 dark:text-red-200">
                {scaffoldError}
              </div>
            ) : null}

            {builtProject ? (
              <div className="rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] overflow-hidden">
                {/* Header bar with Download ZIP & Write to Disk */}
                <div className="p-4 border-b border-blue-900/10 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFD] dark:bg-[#18181B]">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#0B1B3B] dark:text-white">
                        {builtProject.projectName}/
                      </span>
                      <span className="px-2 py-0.5 text-[11px] font-mono rounded bg-[#EAF0FA] dark:bg-[#323238] text-[#102A5C] dark:text-zinc-200">
                        {builtProject.stack}
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-zinc-400">
                        {formatNumber(builtProject.files.length)} files
                      </span>
                      {builtProject.usedAi ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-500/30">
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          <span>AI Generated</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-zinc-300 truncate">
                      {builtProject.summary}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleDownloadProjectZip()}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#102A5C] dark:bg-zinc-600 text-white hover:bg-[#0B1D42] dark:hover:bg-zinc-500"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {language === 'fa' ? 'دانلود کامل (.zip)' : 'Download Project (.zip)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={grantedMounts.length === 0 || writingToDisk}
                      onClick={() => void handleWriteProjectToFolder()}
                      title={grantedMounts.length === 0 ? t.files.noComputerFolders : undefined}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] disabled:opacity-45"
                    >
                      {writingToDisk ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {language === 'fa'
                          ? 'ذخیره در پوشه متصل کامپیوتر'
                          : 'Write to Connected Folder'}
                      </span>
                    </button>
                  </div>
                </div>

                {grantedMounts.length === 0 ? (
                  <div className="px-4 py-2 text-[11px] bg-amber-50 dark:bg-amber-950/35 border-b border-amber-200 dark:border-amber-500/25 text-amber-900 dark:text-amber-200">
                    {language === 'fa'
                      ? 'می‌توانید همین حالا کل پروژه را به صورت .zip دانلود کرده و در VS Code باز کنید، یا از بخش فایل‌ها یک پوشه کامپیوتر متصل کنید تا مستقیم روی دیسک ذخیره شود.'
                      : 'Download the complete .zip right away to open in VS Code, or connect a computer folder in Files to write files straight to disk.'}
                  </div>
                ) : null}

                {writtenPaths ? (
                  <div className="px-4 py-2.5 text-xs bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200">
                    {language === 'fa'
                      ? `${formatNumber(writtenPaths.length)} فایل با موفقیت در پوشه متصل کامپیوتر ذخیره شد.`
                      : `Wrote ${formatNumber(writtenPaths.length)} files to your connected computer folder.`}
                  </div>
                ) : null}

                {/* VS Code Explorer Split Pane */}
                <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[420px]">
                  <aside
                    dir="ltr"
                    className="lg:col-span-4 border-b lg:border-b-0 lg:border-e border-blue-900/10 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] p-3 space-y-3 max-h-[460px] overflow-y-auto"
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400 px-1">
                      Explorer · {builtProject.projectName}
                    </p>
                    {groupedBuilderTree.map(([dirName, filesInDir]) => (
                      <div key={dirName} className="space-y-1">
                        <div className="flex items-center gap-1.5 px-1.5 text-[11px] font-mono font-semibold text-[#1E3A8A] dark:text-zinc-300">
                          <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{dirName === '/' ? '(root)' : `${dirName}/`}</span>
                        </div>
                        <ul className="space-y-0.5 ps-3">
                          {filesInDir.map((file) => {
                            const filename = file.path.split('/').pop() ?? file.path;
                            const isSelected = activeBuilderFileObj?.path === file.path;
                            return (
                              <li key={file.path}>
                                <button
                                  type="button"
                                  onClick={() => setSelectedBuilderFile(file.path)}
                                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs font-mono text-start transition-colors ${
                                    isSelected
                                      ? 'bg-[#102A5C] dark:bg-zinc-600 text-white font-semibold'
                                      : 'text-slate-700 dark:text-zinc-300 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]'
                                  }`}
                                >
                                  <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                                  <span className="truncate">{filename}</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                  </aside>

                  <div dir="ltr" className="lg:col-span-8 flex flex-col bg-white dark:bg-[#1E1E22]">
                    {activeBuilderFileObj ? (
                      <>
                        <div className="px-4 py-2.5 border-b border-blue-900/10 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-[#0B1B3B] dark:text-zinc-100">
                            {activeBuilderFileObj.path}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopyActiveFile(activeBuilderFileObj.content)}
                              className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-blue-900/15 dark:border-zinc-800 text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]"
                            >
                              {copiedFile ? (
                                <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{copiedFile ? 'Copied' : 'Copy'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onDraftInAssistant(
                                  `Review or extend this file (${activeBuilderFileObj.path}) in project ${builtProject.projectName}:\n\n\`\`\`\n${activeBuilderFileObj.content.slice(0, 6000)}\n\`\`\``
                                )
                              }
                              className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#EAF0FA] dark:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 hover:bg-blue-100 dark:hover:bg-[#323238]"
                            >
                              <span>{t.workbench.sendCodeToAi}</span>
                              <ArrowRight className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                        <textarea
                          value={activeBuilderFileObj.content}
                          onChange={(e) =>
                            updateBuiltFileContent(activeBuilderFileObj.path, e.target.value)
                          }
                          spellCheck={false}
                          className="flex-1 min-h-[380px] w-full p-4 font-mono text-xs leading-relaxed bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 focus:outline-none resize-none"
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {activeTab === 'code' ? (
          <section className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1B3B] dark:text-zinc-100">
                <Code2 className="h-4 w-4 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
                <span>{selectedCodePath || t.workbench.tabCode}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {grantedMounts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void loadFolderCodeFiles()}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#27272B] hover:bg-[#EAF0FA] dark:hover:bg-[#323238] text-[#102A5C] dark:text-zinc-200"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.files.refreshFolder}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!codeSnippet.trim()}
                  onClick={() =>
                    onDraftInAssistant(
                      `Analyze, debug, or optimize this code${selectedCodePath ? ` (${selectedCodePath})` : ''}:\n\n\`\`\`\n${codeSnippet.slice(0, 6000)}\n\`\`\``
                    )
                  }
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:opacity-40 text-white"
                >
                  <span>{t.workbench.sendCodeToAi}</span>
                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
                </button>
              </div>
            </div>

            {codeFiles.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-lg bg-[#F8FAFD] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800">
                {codeFiles.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => void openCodeFile(file.path)}
                    className={`px-2.5 py-1 text-xs font-mono rounded border ${
                      selectedCodePath === file.path
                        ? 'bg-[#102A5C] dark:bg-zinc-600 text-white border-[#102A5C] dark:border-zinc-500'
                        : 'bg-white dark:bg-[#1E1E22] text-slate-700 dark:text-zinc-200 border-blue-900/15 dark:border-zinc-800 hover:bg-[#EAF0FA] dark:hover:bg-[#323238]'
                    }`}
                  >
                    {file.path}
                  </button>
                ))}
              </div>
            ) : null}

            <textarea
              rows={12}
              dir="ltr"
              value={codeSnippet}
              onChange={(e) => setCodeSnippet(e.target.value)}
              placeholder="// Load a file from a connected computer folder or paste source code here..."
              className="w-full p-3.5 text-xs sm:text-sm font-mono rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
            />

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-600 dark:text-zinc-300">{codeStatus ?? ''}</span>
              {selectedCodePath ? (
                <button
                  type="button"
                  onClick={() => void saveCodeFile()}
                  className="min-h-[38px] px-4 py-1.5 text-xs font-medium rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#EFF4FB] dark:bg-[#27272B] hover:bg-[#EAF0FA] dark:hover:bg-[#323238] text-[#102A5C] dark:text-zinc-200"
                >
                  {t.files.saveFileChanges}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeTab === 'git' ? (
          <section className="space-y-5">
            <form
              onSubmit={(e) => void handleInspectGit(e)}
              className="p-4 sm:p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] flex flex-col sm:flex-row gap-3"
            >
              <input
                type="text"
                dir="ltr"
                value={gitSubPath}
                onChange={(e) => setGitSubPath(e.target.value)}
                placeholder={t.workbench.gitPathPlaceholder}
                className="flex-1 min-h-[44px] px-3.5 py-2 text-sm font-mono rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={grantedMounts.length === 0}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:bg-slate-200 dark:disabled:bg-zinc-800 disabled:text-slate-400 dark:disabled:text-zinc-500 rounded-lg transition-colors whitespace-nowrap"
              >
                <GitBranch className="h-4 w-4" aria-hidden="true" />
                <span>{t.workbench.inspectGitButton}</span>
              </button>
            </form>

            {grantedMounts.length === 0 ? (
              <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-950/45 text-xs text-amber-900 dark:text-amber-200">
                {t.files.noComputerFolders}
              </div>
            ) : null}

            {gitError ? (
              <div className="p-4 rounded-xl border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs text-red-800 dark:text-red-200">
                {gitError}
              </div>
            ) : null}

            {gitInfo ? (
              <div className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-4 text-xs">
                {typeof gitInfo.note === 'string' ? (
                  <p className="text-slate-600 dark:text-zinc-300 leading-relaxed">{gitInfo.note}</p>
                ) : null}
                {gitInfo.isGitRepo ? (
                  <div className="space-y-4">
                    <dl className="divide-y divide-blue-950/10 dark:divide-zinc-800">
                      <div className="py-2 flex items-center justify-between gap-4">
                        <dt className="text-slate-500 dark:text-zinc-400">{t.workbench.gitBranchLabel}</dt>
                        <dd className="font-mono font-semibold text-[#102A5C] dark:text-zinc-300">
                          {String(gitInfo.currentBranch ?? '—')}
                        </dd>
                      </div>
                      <div className="py-2 flex items-start justify-between gap-4">
                        <dt className="text-slate-500 dark:text-zinc-400">{t.workbench.gitRemotesLabel}</dt>
                        <dd className="font-mono text-slate-700 dark:text-zinc-200 text-end break-all">
                          {Array.isArray(gitInfo.remotes) && gitInfo.remotes.length > 0
                            ? (gitInfo.remotes as string[]).join(', ')
                            : '—'}
                        </dd>
                      </div>
                    </dl>
                    {Array.isArray(gitInfo.recentCommits) && gitInfo.recentCommits.length > 0 ? (
                      <div className="space-y-2">
                        <h4 className="font-semibold text-[#0B1B3B] dark:text-zinc-100">
                          {t.workbench.gitCommitsLabel}
                        </h4>
                        <ul className="divide-y divide-blue-950/10 dark:divide-zinc-800 border border-blue-900/10 dark:border-zinc-800 rounded-lg">
                          {(
                            gitInfo.recentCommits as Array<{ commit: string; message: string }>
                          ).map((c, idx) => (
                            <li key={`${c.commit}-${idx}`} className="px-3 py-2 flex items-center gap-3">
                              <span className="font-mono text-[#1E3A8A] dark:text-zinc-300 shrink-0">
                                {c.commit || 'HEAD'}
                              </span>
                              <span className="text-slate-700 dark:text-zinc-200 truncate">{c.message}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {activeTab === 'tables' ? (
          <section className="space-y-5">
            <form
              onSubmit={handleCreateTable}
              className="p-4 sm:p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] grid grid-cols-1 sm:grid-cols-3 gap-3"
            >
              <input
                type="text"
                dir="auto"
                value={newTableName}
                onChange={(e) => setNewTableName(e.target.value)}
                placeholder={t.workbench.tableNamePlaceholder}
                className="min-h-[44px] px-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
              />
              <input
                type="text"
                dir="auto"
                value={newTableColumns}
                onChange={(e) => setNewTableColumns(e.target.value)}
                placeholder={t.workbench.tableColumnsPlaceholder}
                className="min-h-[44px] px-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newTableName.trim() || !newTableColumns.trim()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:bg-slate-200 dark:disabled:bg-zinc-800 disabled:text-slate-400 dark:disabled:text-zinc-500 rounded-lg transition-colors whitespace-nowrap"
              >
                <Database className="h-4 w-4" aria-hidden="true" />
                <span>{t.workbench.createTableButton}</span>
              </button>
            </form>

            {dataTables.length === 0 ? (
              <div className="p-8 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] text-center space-y-1.5">
                <p className="text-sm font-semibold text-[#0B1B3B] dark:text-zinc-100">
                  {t.workbench.noTablesTitle}
                </p>
                <p className="text-xs text-slate-600 dark:text-zinc-300">{t.workbench.noTablesDesc}</p>
              </div>
            ) : (
              <div className="space-y-5">
                {dataTables.map((table) => {
                  const draft = rowDrafts[table.id] ?? {};
                  const filterText = (tableFilters[table.id] ?? '').trim().toLowerCase();
                  const visibleRows = table.rows
                    .map((r, originalIdx) => ({ r, originalIdx }))
                    .filter(({ r }) =>
                      !filterText
                        ? true
                        : Object.values(r).some((v) =>
                            String(v).toLowerCase().includes(filterText)
                          )
                    );

                  return (
                    <article
                      key={table.id}
                      className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 dir="auto" className="font-display text-base font-semibold text-[#0B1B3B] dark:text-zinc-100">
                            {table.name}
                          </h3>
                          <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                            {formatNumber(table.rows.length)} rows
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="search"
                            dir="auto"
                            value={tableFilters[table.id] ?? ''}
                            onChange={(e) =>
                              setTableFilters((prev) => ({
                                ...prev,
                                [table.id]: e.target.value,
                              }))
                            }
                            placeholder={t.tasks.searchPlaceholder}
                            className="min-h-[34px] px-2.5 py-1 text-xs rounded-md border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleExportCsv(table)}
                            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] text-[#102A5C] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#323238]"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.workbench.exportCsvButton}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteDataTable(table.id)}
                            aria-label={t.tasks.deleteTask}
                            className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md border border-red-200 dark:border-red-500/35 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const cleanRow: Record<string, string> = {};
                          for (const col of table.columns) {
                            cleanRow[col] = (draft[col] ?? '').trim();
                          }
                          if (Object.values(cleanRow).every((v) => !v)) return;
                          onInsertTableRow(table.id, cleanRow);
                          setRowDrafts((prev) => ({ ...prev, [table.id]: {} }));
                        }}
                        className="flex flex-wrap items-center gap-2"
                      >
                        {table.columns.map((col) => (
                          <input
                            key={col}
                            type="text"
                            dir="auto"
                            value={draft[col] ?? ''}
                            onChange={(e) =>
                              setRowDrafts((prev) => ({
                                ...prev,
                                [table.id]: { ...draft, [col]: e.target.value },
                              }))
                            }
                            placeholder={col}
                            className="min-w-[120px] flex-1 min-h-[36px] px-2.5 py-1 text-xs rounded-md border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                          />
                        ))}
                        <button
                          type="submit"
                          className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md bg-[#102A5C] dark:bg-zinc-600 text-white hover:bg-[#0B1D42] dark:hover:bg-zinc-500 whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.workbench.addRowButton}</span>
                        </button>
                      </form>

                      <div className="overflow-x-auto border border-blue-900/10 dark:border-zinc-800 rounded-lg">
                        <table className="w-full text-start border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-blue-950/10 dark:border-zinc-800 bg-[#EFF4FB] dark:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 font-medium">
                              {table.columns.map((col) => (
                                <th key={col} className="py-2 px-3 text-start">
                                  {col}
                                </th>
                              ))}
                              <th className="py-2 px-3 text-end" />
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-blue-950/10 dark:divide-zinc-800">
                            {visibleRows.map(({ r, originalIdx }) => (
                              <tr key={originalIdx} className="hover:bg-[#F5F8FD] dark:hover:bg-[#27272B]/60">
                                {table.columns.map((col) => (
                                  <td key={col} dir="auto" className="py-2 px-3 text-slate-700 dark:text-zinc-200">
                                    {r[col] || '—'}
                                  </td>
                                ))}
                                <td className="py-2 px-3 text-end">
                                  <button
                                    type="button"
                                    onClick={() => onDeleteTableRow(table.id, originalIdx)}
                                    aria-label={t.tasks.deleteTask}
                                    className="p-1 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 rounded"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
