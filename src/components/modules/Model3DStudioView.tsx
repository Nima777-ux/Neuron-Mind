import {
  Box,
  Check,
  Download,
  FileBox,
  FolderPlus,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { useLanguage } from '../../i18n/languageContext';
import { resilientApiFetch } from '../../services/apiClient';
import { exportModelInFormat } from '../../lib/model3d/exporters';
import { buildVolumetricReliefModelFromImage } from '../../lib/model3d/imageReliefBuilder';
import {
  buildModelGroupFromBlueprint,
  disposeModelGroup,
  loadPhotoSurfaceData,
} from '../../lib/model3d/meshBuilder';
import type {
  BuiltModelStats,
  Model3DBlueprint,
  Model3DExportFormat,
} from '../../lib/model3d/types';
import {
  writeComputerBinaryFile,
  type ComputerFolderMount,
} from '../../lib/platform/computerFiles';

interface Model3DStudioViewProps {
  computerMounts: ComputerFolderMount[];
  onRefreshMounts: () => Promise<void>;
  onLogActivity: (entry: {
    category: 'files' | 'system';
    title: string;
    details?: string;
    status: 'success' | 'warning' | 'error';
  }) => void;
}

interface GeneratedExportFile {
  format: Model3DExportFormat;
  filename: string;
  blob: Blob;
  sizeBytes: number;
}

interface GeneratedAssetBundle {
  modelName: string;
  subjectLabel: string;
  reconstructionMode: 'ai_blueprint' | 'pixel_relief';
  stats: BuiltModelStats;
  files: Record<Model3DExportFormat, GeneratedExportFile>;
}

const FORMAT_OPTIONS: Array<{
  id: Model3DExportFormat;
  ext: string;
  title: string;
  engines: string;
}> = [
  {
    id: 'usd',
    ext: '.usd',
    title: 'OpenUSD ASCII',
    engines: 'Unreal Engine · Blender · Unity USD · Houdini',
  },
  {
    id: 'glb',
    ext: '.glb',
    title: 'Binary glTF 2.0',
    engines: 'Godot · Blender · Unreal 5 · Unity',
  },
  {
    id: 'fbx',
    ext: '.fbx',
    title: 'Binary FBX 7.4',
    engines: 'Unity · Unreal Engine · Blender · Godot',
  },
  {
    id: 'obj',
    ext: '.obj',
    title: 'Wavefront OBJ',
    engines: 'All Game Engines & 3D Editors',
  },
];

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function sanitizeBaseName(raw: string): string {
  const stem = raw.replace(/\.[^.]+$/, '');
  const clean = stem.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return clean ? clean.slice(0, 42) : 'Generated_3D_Model';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function Model3DStudioView({
  computerMounts,
  onRefreshMounts,
  onLogActivity,
}: Model3DStudioViewProps) {
  const { language } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string>('');
  const [imageMime, setImageMime] = useState<string>('image/png');
  const [isDragging, setIsDragging] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [detailLevel, setDetailLevel] = useState<'standard' | 'high'>('high');
  const [selectedFormat, setSelectedFormat] = useState<Model3DExportFormat>('glb');
  const [selectedMountId, setSelectedMountId] = useState<string>('');

  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [generatedBundle, setGeneratedBundle] = useState<GeneratedAssetBundle | null>(null);

  const grantedMounts = computerMounts.filter((m) => m.permission === 'granted');
  const resolvedMountId =
    grantedMounts.find((m) => m.id === selectedMountId)?.id ?? grantedMounts[0]?.id ?? '';

  const handleImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMsg(
        language === 'fa'
          ? 'لطفاً یک فایل تصویر معتبر (PNG, JPG, WEBP) انتخاب کنید.'
          : 'Please choose a valid image file (PNG, JPG, WEBP).'
      );
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setGeneratedBundle(null);
    setImageName(file.name);
    setImageMime(file.type || 'image/png');

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });

    setImageDataUrl(dataUrl);
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleImageFile(file);
    e.target.value = '';
  };

  const onDropFile = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleImageFile(file);
  };

  const downscaleForVisionAnalysis = async (
    dataUrl: string
  ): Promise<{ base64: string; mime: string }> => {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode uploaded image.'));
      el.src = dataUrl;
    });
    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 512, img.naturalHeight || 512));
    const w = Math.max(64, Math.round((img.naturalWidth || 512) * scale));
    const h = Math.max(64, Math.round((img.naturalHeight || 512) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { base64: dataUrl, mime: imageMime };
    }
    ctx.drawImage(img, 0, 0, w, h);
    return { base64: canvas.toDataURL('image/jpeg', 0.86), mime: 'image/jpeg' };
  };

  const parseJsonSafely = (rawText: string): unknown | null => {
    const trimmed = rawText.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      return null;
    }
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  };

  const handleGenerate = async () => {
    if (!imageDataUrl) {
      setErrorMsg(
        language === 'fa'
          ? 'ابتدا یک عکس از کاراکتر یا شیء مورد نظر آپلود کنید.'
          : 'Upload a reference picture first to generate a 3D model.'
      );
      return;
    }

    setIsGenerating(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const compact = await downscaleForVisionAnalysis(imageDataUrl);
      let aiBlueprint: Model3DBlueprint | null = null;
      let badInputMessage: string | null = null;

      try {
        const response = await resilientApiFetch(
          '/api/model3d/generate',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: compact.base64,
              mimeType: compact.mime,
              prompt: prompt.trim() || undefined,
              detailLevel,
            }),
          },
          { retries: 2, timeoutMs: 35000, expectJson: true }
        );

        const rawText = await response.text();
        const parsed = parseJsonSafely(rawText) as
          | Model3DBlueprint
          | { error?: { code?: string; message?: string } }
          | null;

        if (response.ok && parsed && 'parts' in parsed && Array.isArray(parsed.parts)) {
          aiBlueprint = parsed;
        } else if (
          response.status === 400 &&
          parsed &&
          'error' in parsed &&
          parsed.error?.message
        ) {
          badInputMessage = parsed.error.message;
        }
      } catch {
        // Network error or non-JSON gateway response -> fall through cleanly to on-device relief reconstruction
      }

      if (badInputMessage) {
        throw new Error(badInputMessage);
      }

      const fallbackBase = sanitizeBaseName(imageName || 'Model_3D');
      let builtGroup;
      let stats: BuiltModelStats;
      let modelName = fallbackBase;
      let subjectLabel = prompt.trim() || fallbackBase.replace(/_/g, ' ');
      let reconstructionMode: 'ai_blueprint' | 'pixel_relief' = 'pixel_relief';
      let textureToDispose: { dispose: () => void } | null = null;

      if (aiBlueprint) {
        const photoSurface = await loadPhotoSurfaceData(imageDataUrl);
        textureToDispose = photoSurface.texture;
        const built = buildModelGroupFromBlueprint({
          blueprint: aiBlueprint,
          photoSurface,
          textureMode: 'photo',
          wireframe: false,
          detailLevel,
        });
        builtGroup = built.group;
        stats = built.stats;
        modelName = aiBlueprint.modelName || fallbackBase;
        subjectLabel = aiBlueprint.detectedSubject || subjectLabel;
        reconstructionMode = 'ai_blueprint';
      } else {
        const relief = await buildVolumetricReliefModelFromImage(imageDataUrl, fallbackBase);
        builtGroup = relief.group;
        stats = relief.stats;
        textureToDispose = relief.photoTexture;
        reconstructionMode = 'pixel_relief';
      }

      try {
        const formats: Model3DExportFormat[] = ['usd', 'glb', 'fbx', 'obj'];
        const filesMap = {} as Record<Model3DExportFormat, GeneratedExportFile>;
        for (const fmt of formats) {
          const exported = await exportModelInFormat(builtGroup, fmt, modelName);
          filesMap[fmt] = {
            format: fmt,
            filename: exported.filename,
            blob: exported.blob,
            sizeBytes: exported.blob.size,
          };
        }

        setGeneratedBundle({
          modelName,
          subjectLabel,
          reconstructionMode,
          stats,
          files: filesMap,
        });

        setStatusMsg(
          language === 'fa'
            ? `مدل سه‌بعدی «${modelName}» در هر ۴ فرمت (USD, GLB, FBX, OBJ) آماده شد.`
            : `3D model "${modelName}" generated in all 4 formats (USD, GLB, FBX, OBJ). Select any format below to download.`
        );

        onLogActivity({
          category: 'system',
          title: `Generated 3D model: ${modelName}`,
          details: `USD/GLB/FBX/OBJ ready (${stats.triangleCount} tris)`,
          status: 'success',
        });
      } finally {
        disposeModelGroup(builtGroup);
        textureToDispose?.dispose();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '3D model generation failed.';
      setErrorMsg(message);
      onLogActivity({
        category: 'system',
        title: '3D model generation failed',
        details: message,
        status: 'error',
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadSelected = async (
    formatOverride?: Model3DExportFormat,
    saveToFolder = false
  ) => {
    if (!generatedBundle) return;
    const fmt = formatOverride ?? selectedFormat;
    const item = generatedBundle.files[fmt];
    if (!item) return;

    setErrorMsg(null);
    if (saveToFolder && resolvedMountId) {
      const targetMount = grantedMounts.find((m) => m.id === resolvedMountId);
      if (!targetMount) {
        setErrorMsg('Selected computer folder is no longer available.');
        return;
      }
      const bytes = new Uint8Array(await item.blob.arrayBuffer());
      const destPath = `${targetMount.name}/3DModels/${item.filename}`;
      await writeComputerBinaryFile(computerMounts, destPath, bytes);
      await onRefreshMounts();
      setStatusMsg(
        language === 'fa'
          ? `فایل ${item.filename} در پوشه ${targetMount.name}/3DModels ذخیره شد.`
          : `Saved ${item.filename} to ${targetMount.name}/3DModels.`
      );
      onLogActivity({
        category: 'files',
        title: `Saved ${item.filename} to PC folder`,
        details: formatBytes(item.sizeBytes),
        status: 'success',
      });
    } else {
      triggerBlobDownload(item.blob, item.filename);
      setStatusMsg(
        language === 'fa'
          ? `فایل ${item.filename} (${formatBytes(item.sizeBytes)}) دانلود شد.`
          : `Downloaded ${item.filename} (${formatBytes(item.sizeBytes)}).`
      );
      onLogActivity({
        category: 'files',
        title: `Downloaded 3D model ${item.filename}`,
        details: `Format: ${fmt.toUpperCase()} · ${formatBytes(item.sizeBytes)}`,
        status: 'success',
      });
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-[#121214] text-slate-900 dark:text-zinc-100 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Clean Module Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-zinc-800">
          <div>
            <h2 className="font-display text-xl font-bold tracking-tight text-[#0B1B3B] dark:text-zinc-100 flex items-center gap-2.5">
              <Box className="w-5 h-5 text-blue-600 dark:text-sky-400 shrink-0" />
              <span>{language === 'fa' ? 'ساخت مدل سه‌بعدی از تصویر' : '3D Model Generator'}</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 mt-1">
              {language === 'fa'
                ? 'عکس کاراکتر یا شیء خود را ارسال کنید تا مدل سه‌بعدی دقیق آن در فرمت‌های USD، GLB، FBX و OBJ ساخته شود.'
                : 'Upload any character or object picture to generate an exact 3D model in USD, GLB, FBX, and OBJ for Unity, Unreal Engine, Godot, and Blender.'}
            </p>
          </div>
          {generatedBundle || imageDataUrl ? (
            <button
              type="button"
              onClick={() => {
                setImageDataUrl(null);
                setImageName('');
                setGeneratedBundle(null);
                setStatusMsg(null);
                setErrorMsg(null);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] text-xs font-medium text-slate-600 dark:text-zinc-300 hover:text-red-600 dark:hover:text-red-400 flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{language === 'fa' ? 'شروع مجدد' : 'Clear'}</span>
            </button>
          ) : null}
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Card: Image Input + Generate */}
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                {language === 'fa' ? '۱. ارسال تصویر' : '1. Upload Reference Picture'}
              </h3>
              {imageDataUrl ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-xs font-medium text-blue-600 dark:text-sky-400 hover:underline whitespace-nowrap"
                >
                  {language === 'fa' ? 'تغییر تصویر' : 'Replace image'}
                </button>
              ) : null}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={onFileInputChange}
              className="hidden"
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={onDropFile}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
              }}
              className={`cursor-pointer rounded-xl border-2 border-dashed transition-colors p-4 flex flex-col items-center justify-center text-center min-h-[210px] ${
                isDragging
                  ? 'border-blue-500 bg-blue-50/70 dark:bg-sky-950/30'
                  : 'border-slate-300 dark:border-zinc-700 hover:border-blue-400 dark:hover:border-sky-500/60 bg-slate-50/70 dark:bg-[#1E1E22]/60'
              }`}
            >
              {imageDataUrl ? (
                <div className="w-full space-y-2.5">
                  <img
                    src={imageDataUrl}
                    alt={imageName || 'Reference'}
                    className="max-h-52 mx-auto rounded-lg object-contain border border-slate-200 dark:border-zinc-700 bg-slate-900"
                  />
                  <p className="text-xs font-medium text-slate-600 dark:text-zinc-300 truncate">
                    {imageName}
                  </p>
                </div>
              ) : (
                <div className="py-5 space-y-2">
                  <ImagePlus className="w-9 h-9 mx-auto text-blue-600 dark:text-sky-400" />
                  <p className="text-sm font-medium text-slate-700 dark:text-zinc-200">
                    {language === 'fa'
                      ? 'تصویر را بکشید و رها کنید یا کلیک کنید'
                      : 'Drop or click to select a picture'}
                  </p>
                  <p className="text-xs text-slate-400">PNG · JPG · WEBP</p>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="model3d-prompt"
                className="text-xs font-semibold text-slate-700 dark:text-zinc-300 block mb-1.5"
              >
                {language === 'fa' ? 'توضیحات اختیاری مدل' : 'Optional Object / Character Notes'}
              </label>
              <input
                id="model3d-prompt"
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  language === 'fa'
                    ? 'مثلاً: کاراکتر بازی کامل، جزئیات عینک و لباس'
                    : 'e.g. Character full body, smooth surface, game prop'
                }
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-zinc-300">
                {language === 'fa' ? 'دقت هندسه' : 'Geometry Detail'}
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-700 p-0.5 bg-slate-100 dark:bg-[#1E1E22]">
                {(['standard', 'high'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setDetailLevel(lvl)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      detailLevel === lvl
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {lvl === 'standard'
                      ? language === 'fa'
                        ? 'استاندارد'
                        : 'Standard'
                      : language === 'fa'
                        ? 'کیفیت بالا'
                        : 'High Detail'}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={isGenerating || !imageDataUrl}
              onClick={() => void handleGenerate()}
              className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {language === 'fa'
                      ? 'در حال تولید فایل‌های سه‌بعدی...'
                      : 'Generating 3D Model Files...'}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {language === 'fa' ? 'تولید مدل سه‌بعدی' : 'Generate 3D Model'}
                  </span>
                </>
              )}
            </button>

            {errorMsg ? (
              <div className="p-3 rounded-lg border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/35 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            ) : null}

            {statusMsg ? (
              <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/35 text-xs text-emerald-700 dark:text-emerald-300">
                {statusMsg}
              </div>
            ) : null}
          </section>

          {/* Right Card: Generated 3D Outputs & Format Chooser */}
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-800 dark:text-zinc-100">
                {language === 'fa'
                  ? '۲. انتخاب فرمت و دانلود مدل سه‌بعدی'
                  : '2. Generated Formats (USD · GLB · FBX · OBJ)'}
              </h3>
              <span className="text-[11px] font-medium text-slate-400">
                Y-Up · 1 unit = 1m
              </span>
            </div>

            {generatedBundle ? (
              <div className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50/80 dark:bg-[#1E1E22]/80 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {imageDataUrl ? (
                    <img
                      src={imageDataUrl}
                      alt={generatedBundle.modelName}
                      className="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-zinc-700 shrink-0"
                    />
                  ) : (
                    <FileBox className="w-10 h-10 text-blue-600 dark:text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-zinc-100 truncate">
                      {generatedBundle.modelName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                      {generatedBundle.subjectLabel}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Triangles</span>
                    <span className="font-semibold">
                      {generatedBundle.stats.triangleCount.toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Vertices</span>
                    <span className="font-semibold">
                      {generatedBundle.stats.vertexCount.toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Size (m)</span>
                    <span className="font-semibold">
                      {generatedBundle.stats.boundsSize[0]}×{generatedBundle.stats.boundsSize[1]}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#1E1E22]/40 p-5 text-center space-y-1">
                <FileBox className="w-8 h-8 mx-auto text-slate-400" />
                <p className="text-xs sm:text-sm font-medium text-slate-600 dark:text-zinc-300">
                  {language === 'fa'
                    ? 'پس از زدن دکمه تولید، هر ۴ فرمت زیر آماده انتخاب و دانلود می‌شوند.'
                    : 'Click Generate 3D Model to produce all 4 engine-ready formats below.'}
                </p>
              </div>
            )}

            {/* All 4 Formats Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {FORMAT_OPTIONS.map((fmt) => {
                const active = selectedFormat === fmt.id;
                const fileEntry = generatedBundle?.files[fmt.id];
                return (
                  <div
                    key={fmt.id}
                    onClick={() => setSelectedFormat(fmt.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setSelectedFormat(fmt.id);
                    }}
                    className={`cursor-pointer rounded-xl border p-3.5 transition-colors flex flex-col justify-between gap-2.5 ${
                      active
                        ? 'border-blue-600 dark:border-sky-400 bg-blue-50/75 dark:bg-sky-950/35'
                        : 'border-slate-200 dark:border-zinc-700 hover:border-slate-300 dark:hover:border-zinc-600 bg-white dark:bg-[#1E1E22]/55'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold uppercase tracking-wide text-slate-900 dark:text-zinc-100">
                          {fmt.ext}
                        </span>
                        <div className="flex items-center gap-2">
                          {fileEntry ? (
                            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                              {formatBytes(fileEntry.sizeBytes)}
                            </span>
                          ) : null}
                          {active ? (
                            <Check className="w-4 h-4 text-blue-600 dark:text-sky-400" />
                          ) : null}
                        </div>
                      </div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-zinc-200 mt-1">
                        {fmt.title}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                        {fmt.engines}
                      </p>
                    </div>

                    {fileEntry ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedFormat(fmt.id);
                          void handleDownloadSelected(fmt.id, false);
                        }}
                        className="w-full py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>
                          {language === 'fa'
                            ? `دانلود ${fmt.ext.toUpperCase()}`
                            : `Download ${fileEntry.filename}`}
                        </span>
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Primary Download Selected Format + Optional PC Folder Save */}
            <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                disabled={!generatedBundle}
                onClick={() => void handleDownloadSelected(selectedFormat, false)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>
                  {language === 'fa'
                    ? `دانلود فرمت انتخاب‌شده (${selectedFormat.toUpperCase()})`
                    : `Download Selected (${selectedFormat.toUpperCase()})`}
                </span>
              </button>

              {grantedMounts.length > 0 ? (
                <div className="flex items-center gap-2 sm:w-auto">
                  {grantedMounts.length > 1 ? (
                    <select
                      value={resolvedMountId}
                      onChange={(e) => setSelectedMountId(e.target.value)}
                      className="px-2.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] text-slate-700 dark:text-zinc-200"
                    >
                      {grantedMounts.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <button
                    type="button"
                    disabled={!generatedBundle}
                    onClick={() => void handleDownloadSelected(selectedFormat, true)}
                    className="py-2.5 px-4 rounded-xl border border-blue-200 dark:border-sky-500/40 bg-blue-50 dark:bg-sky-950/35 hover:bg-blue-100 dark:hover:bg-sky-900/45 disabled:opacity-45 text-xs font-semibold text-blue-700 dark:text-sky-300 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span>
                      {language === 'fa' ? 'ذخیره در پوشه کامپیوتر' : 'Save to PC Folder'}
                    </span>
                  </button>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
