import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import {
  GeminiConfigurationError,
  GeminiUpstreamError,
} from '../services/geminiClient.ts';
import {
  generate3DModelBlueprint,
} from '../services/model3dService.ts';
import {
  convertAndMergeOfficeFiles,
  generateOfficeFile,
  type OfficeConversionTarget,
  type OfficeFormat,
} from '../services/officeService.ts';
import {
  generateCodingProject,
  type ProjectStack,
} from '../services/projectBuilderService.ts';
import {
  formatUpstreamErrorMessage,
  isPublicHttpUrl,
} from '../services/researchService.ts';

const ALLOWED_STACKS = new Set<ProjectStack>([
  'react-js',
  'react-vite-ts',
  'nextjs',
  'vue-vite',
  'node-express',
  'python-fastapi',
  'python-cli',
  'static-web',
]);

const ALLOWED_FORMATS = new Set<OfficeFormat>([
  'docx',
  'xlsx',
  'pptx',
  'pdf',
  'csv',
  'md',
]);

const ALLOWED_CONVERSIONS = new Set<OfficeConversionTarget>([
  'merge_pdf',
  'to_pdf',
  'to_docx',
  'to_xlsx',
  'to_pptx',
]);

function readSysfsValue(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

function sendError(res: Response, error: unknown): void {
  if (
    error instanceof GeminiConfigurationError ||
    error instanceof GeminiUpstreamError
  ) {
    res.status(error.statusCode).json({
      error: { code: error.code, message: error.message },
    });
    return;
  }
  const message = formatUpstreamErrorMessage(error, 'en');
  res.status(422).json({
    error: { code: 'WORKSPACE_TOOL_ERROR', message },
  });
}

export function createWorkspaceToolsRouter(): Router {
  const router = Router();

  // 1. Complete VS Code Project Builder (React, Next.js, Vue, Node, Python, Web)
  router.post('/workbench/generate-project', async (req: Request, res: Response) => {
    const projectName =
      typeof req.body?.projectName === 'string' && req.body.projectName.trim()
        ? req.body.projectName.trim()
        : 'my-app';
    const rawStack = String(req.body?.stack ?? 'react-js') as ProjectStack;
    const stack: ProjectStack = ALLOWED_STACKS.has(rawStack) ? rawStack : 'react-js';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const useAi = Boolean(req.body?.useAi);

    try {
      const result = await generateCodingProject({
        projectName,
        stack,
        prompt,
        useAi,
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  // 2. Office Studio: Create Word, Excel, PowerPoint, PDF, CSV, Markdown
  router.post('/office/generate', async (req: Request, res: Response) => {
    const rawFormat = String(req.body?.format ?? 'docx') as OfficeFormat;
    const format: OfficeFormat = ALLOWED_FORMATS.has(rawFormat) ? rawFormat : 'docx';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : undefined;
    const subtitle =
      typeof req.body?.subtitle === 'string' ? req.body.subtitle.trim() : undefined;
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : undefined;
    const content =
      typeof req.body?.content === 'string' ? req.body.content.trim() : undefined;
    const useAi = Boolean(req.body?.useAi);
    const language = req.body?.language === 'fa' ? 'fa' : 'en';

    if (!prompt && !content && !title) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: 'Enter a topic prompt, title, or document content.',
        },
      });
      return;
    }

    try {
      const artifact = await generateOfficeFile({
        format,
        title,
        subtitle,
        prompt,
        content,
        useAi,
        language,
      });
      res.json(artifact);
    } catch (error) {
      sendError(res, error);
    }
  });

  // 3. Universal File Merger & Bidirectional Converter (PDF<->Word, Excel<->PDF, PPTX->PDF, Merge PDFs)
  router.post('/office/convert-merge', async (req: Request, res: Response) => {
    const rawOp = String(req.body?.operation ?? 'merge_pdf') as OfficeConversionTarget;
    const operation: OfficeConversionTarget = ALLOWED_CONVERSIONS.has(rawOp)
      ? rawOp
      : 'merge_pdf';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : undefined;
    const rawFiles = Array.isArray(req.body?.files) ? req.body.files : [];

    const files = rawFiles
      .filter(
        (f: unknown): f is { name: string; base64Data: string } =>
          Boolean(f) &&
          typeof (f as { name?: unknown }).name === 'string' &&
          typeof (f as { base64Data?: unknown }).base64Data === 'string'
      )
      .slice(0, 20)
      .map((f: { name: string; base64Data: string }) => ({
        name: f.name.trim(),
        base64Data: f.base64Data,
      }));

    if (files.length === 0) {
      res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'Upload at least one file.' },
      });
      return;
    }

    try {
      const artifact = await convertAndMergeOfficeFiles({
        files,
        operation,
        title,
      });
      res.json(artifact);
    } catch (error) {
      sendError(res, error);
    }
  });

  // 4. Battery Hardware Diagnostics (reads real Linux /sys/class/power_supply if exposed)
  router.get('/system/battery', (_req: Request, res: Response) => {
    const baseDir = '/sys/class/power_supply';
    const batteries: Array<Record<string, string | number | null>> = [];
    let acOnline: boolean | null = null;

    if (fs.existsSync(baseDir)) {
      try {
        const entries = fs.readdirSync(baseDir);
        for (const entry of entries) {
          const full = path.join(baseDir, entry);
          const type = readSysfsValue(path.join(full, 'type'));
          if (type === 'Mains') {
            const online = readSysfsValue(path.join(full, 'online'));
            if (online !== null) acOnline = online === '1';
          } else if (type === 'Battery') {
            const cap = readSysfsValue(path.join(full, 'capacity'));
            const capacityLevel = readSysfsValue(path.join(full, 'capacity_level'));
            const status = readSysfsValue(path.join(full, 'status'));
            const energyFull = readSysfsValue(path.join(full, 'energy_full'));
            const energyFullDesign = readSysfsValue(path.join(full, 'energy_full_design'));
            const chargeFull = readSysfsValue(path.join(full, 'charge_full'));
            const chargeFullDesign = readSysfsValue(path.join(full, 'charge_full_design'));
            const voltageNow = readSysfsValue(path.join(full, 'voltage_now'));
            const voltageMinDesign = readSysfsValue(path.join(full, 'voltage_min_design'));
            const powerNow = readSysfsValue(path.join(full, 'power_now'));
            const currentNow = readSysfsValue(path.join(full, 'current_now'));
            const tempRaw = readSysfsValue(path.join(full, 'temp'));
            const cycleCount = readSysfsValue(path.join(full, 'cycle_count'));
            const technology = readSysfsValue(path.join(full, 'technology'));
            const manufacturer = readSysfsValue(path.join(full, 'manufacturer'));
            const modelName = readSysfsValue(path.join(full, 'model_name'));

            const voltageNowMv = voltageNow ? Math.round(Number(voltageNow) / 1000) : null;
            const voltageDesignMv = voltageMinDesign ? Math.round(Number(voltageMinDesign) / 1000) : null;
            const refVoltageV = (voltageDesignMv ?? voltageNowMv ?? 11400) / 1000;

            const fullNum = energyFull
              ? Number(energyFull)
              : chargeFull
                ? Number(chargeFull) * refVoltageV
                : null;
            const designNum = energyFullDesign
              ? Number(energyFullDesign)
              : chargeFullDesign
                ? Number(chargeFullDesign) * refVoltageV
                : null;
            const healthPct =
              fullNum && designNum && designNum > 0
                ? Math.round((fullNum / designNum) * 1000) / 10
                : null;

            const powerNowW = powerNow
              ? Math.round((Number(powerNow) / 1_000_000) * 100) / 100
              : currentNow && voltageNow
                ? Math.round(((Number(currentNow) * Number(voltageNow)) / 1e12) * 100) / 100
                : null;
            const tempC = tempRaw ? Math.round((Number(tempRaw) / 10) * 10) / 10 : null;

            batteries.push({
              name: entry,
              capacityPercent: cap ? Number(cap) : null,
              capacityLevel,
              status,
              technology,
              manufacturer,
              modelName,
              energyFullMwh: fullNum ? Math.round(fullNum / 1000) : null,
              energyFullDesignMwh: designNum ? Math.round(designNum / 1000) : null,
              voltageNowMv,
              voltageDesignMv,
              powerNowW,
              tempC,
              cycleCount: cycleCount ? Number(cycleCount) : null,
              healthPercent: healthPct,
            });
          }
        }
      } catch {
        // ignore sysfs read failures
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      hardwareDetected: batteries.length > 0,
      acOnline,
      batteries,
      platform: os.platform(),
      timestamp: new Date().toISOString(),
    });
  });

  // 5. Internet & Wi-Fi Speed Test + Network Diagnostics
  router.get('/network/info', (req: Request, res: Response) => {
    const interfaces = os.networkInterfaces();
    const activeInterfaces: Array<{
      name: string;
      family: string;
      address: string;
      internal: boolean;
    }> = [];

    for (const [name, list] of Object.entries(interfaces)) {
      if (!list) continue;
      for (const item of list) {
        if (!item.internal) {
          activeInterfaces.push({
            name,
            family: item.family,
            address: item.address,
            internal: item.internal,
          });
        }
      }
    }

    const forwarded = req.headers['x-forwarded-for'];
    const clientIp = Array.isArray(forwarded)
      ? forwarded[0]
      : typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : req.ip || 'unknown';

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      clientIp,
      serverHost: os.hostname(),
      activeInterfaces: activeInterfaces.slice(0, 12),
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/network/ping', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ts: Date.now() });
  });

  router.get('/network/speedtest-download', (req: Request, res: Response) => {
    const rawBytes = Number(req.query.bytes ?? 1024 * 1024);
    const bytes = Math.max(64 * 1024, Math.min(20 * 1024 * 1024, Math.floor(rawBytes || 1024 * 1024)));
    // Use high-entropy random chunk repeated to fill requested length cleanly
    const seedChunk = crypto.randomBytes(64 * 1024);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(bytes));

    let sent = 0;
    while (sent < bytes) {
      const remaining = bytes - sent;
      const slice = remaining >= seedChunk.byteLength ? seedChunk : seedChunk.subarray(0, remaining);
      res.write(slice);
      sent += slice.byteLength;
    }
    res.end();
  });

  router.post('/network/speedtest-upload', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const contentLengthHeader = Number(req.headers['content-length'] ?? 0);
    const bodySize =
      typeof req.body?.payload === 'string'
        ? Buffer.byteLength(req.body.payload, 'utf8')
        : contentLengthHeader;
    res.json({ ok: true, receivedBytes: bodySize, ts: Date.now() });
  });

  router.post('/network/check-host', async (req: Request, res: Response) => {
    const rawInput = typeof req.body?.target === 'string' ? req.body.target.trim() : '';
    if (!rawInput) {
      res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'Enter a domain or URL to inspect.' },
      });
      return;
    }

    const normalizedUrl = /^https?:\/\//i.test(rawInput) ? rawInput : `https://${rawInput}`;
    try {
      const parsed = isPublicHttpUrl(normalizedUrl);
      const t0 = performance.now();
      const lookup = await dns.lookup(parsed.hostname);
      const dnsMs = Math.round(performance.now() - t0);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const tHttp = performance.now();
      let statusCode = 0;
      let reachable = false;
      let finalUrl = parsed.toString();

      try {
        const resp = await fetch(parsed.toString(), {
          method: 'HEAD',
          redirect: 'follow',
          signal: controller.signal,
        });
        statusCode = resp.status;
        reachable = true;
        finalUrl = resp.url || finalUrl;
      } catch {
        const respGet = await fetch(parsed.toString(), {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
        });
        await respGet.body?.cancel().catch(() => undefined);
        statusCode = respGet.status;
        reachable = true;
        finalUrl = respGet.url || finalUrl;
      } finally {
        clearTimeout(timer);
      }

      const httpMs = Math.round(performance.now() - tHttp);
      res.json({
        url: finalUrl,
        hostname: parsed.hostname,
        resolvedIp: lookup.address,
        ipFamily: lookup.family,
        dnsLatencyMs: dnsMs,
        httpLatencyMs: httpMs,
        statusCode,
        reachable,
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  // 6. Image-to-3D Model Generator (Multimodal Gemini Vision -> 3D Blueprint)
  router.post('/model3d/generate', async (req: Request, res: Response) => {
    const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType.trim()
        : 'image/png';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : undefined;
    const detailLevel = req.body?.detailLevel === 'high' ? 'high' : 'standard';

    if (!imageBase64.trim()) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: 'Upload a reference picture first to generate a 3D model.',
        },
      });
      return;
    }

    try {
      const blueprint = await generate3DModelBlueprint({
        imageBase64,
        mimeType,
        prompt,
        detailLevel,
      });
      res.json(blueprint);
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}
