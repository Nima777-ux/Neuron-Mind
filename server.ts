import 'dotenv/config';
import express, { type Express } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getServerConfig } from './server/config/env.ts';
import { AgentOrchestrator } from './server/core/agentOrchestrator.ts';
import { ToolRegistry } from './server/core/toolRegistry.ts';
import { defaultAgentModules } from './server/modules/defaultModules.ts';
import { InMemoryConversationStore } from './server/persistence/memoryStore.ts';
import { createAgentRouter } from './server/routes/agentRoutes.ts';
import { createDownloadRouter } from './server/routes/downloadRoutes.ts';
import { createToolsRouter } from './server/routes/toolsRoutes.ts';
import { createWorkspaceToolsRouter } from './server/routes/workspaceToolsRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function createServer(): Promise<{ app: Express; httpServer: http.Server }> {
  const config = getServerConfig();
  const app = express();
  const httpServer = http.createServer(app);

  app.use(express.json({ limit: '50mb' }));

  const allowedOriginSet = new Set(config.allowedOrigins);
  const isAllowedOrigin = (origin: string, reqHost?: string): boolean => {
    if (allowedOriginSet.has(origin)) return true;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
    if (/^(capacitor|ionic|tauri):\/\//i.test(origin)) return true;
    if (/^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)\d+(\.\d+)?(:\d+)?$/i.test(origin)) {
      return true;
    }
    try {
      const originUrl = new URL(origin);
      if (reqHost && originUrl.host.toLowerCase() === reqHost.toLowerCase()) {
        return true;
      }
      if (/^([a-z0-9-]+\.)?tauri\.localhost$/i.test(originUrl.hostname)) {
        return true;
      }
      if (/^ais-(dev|pre)-3cysbecvm4thgw3c4bg56j-545566137884\.europe-west2\.run\.app$/i.test(originUrl.hostname)) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  app.use('/api', (req, res, next) => {
    res.setHeader('X-Neuron-Api', '1');
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, proxy-revalidate'
    );
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin, req.get('host'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET,POST,PUT,PATCH,DELETE,OPTIONS'
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Cache-Control, Pragma, X-Requested-With'
      );
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-Neuron-Api, X-Download-Filename, X-Download-Mime, X-Download-Size, X-Source-Url, Content-Disposition'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const registry = new ToolRegistry();
  for (const mod of defaultAgentModules) {
    registry.register(mod);
  }

  const conversationStore = new InMemoryConversationStore();
  const orchestrator = new AgentOrchestrator(registry, conversationStore);

  app.use('/api', createAgentRouter(orchestrator));
  app.use('/api', createToolsRouter());
  app.use('/api', createWorkspaceToolsRouter());
  app.use('/api/downloads', createDownloadRouter(__dirname));

  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: {
        code: 'API_NOT_FOUND',
        message: 'Requested API endpoint does not exist.',
      },
    });
  });

  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Internal API error.';
      if (!res.headersSent) {
        res.status(status).json({
          error: {
            code: 'API_INTERNAL_ERROR',
            message,
          },
        });
      }
    }
  );

  const isRunningViaTsx =
    process.env.npm_lifecycle_event === 'dev' ||
    process.execArgv.some((arg) => arg.includes('tsx')) ||
    Boolean(process.env.TSX_VERSION);
  const distDir = path.resolve(__dirname, 'dist');
  const shouldUseViteDev =
    config.nodeEnv !== 'production' &&
    process.env.npm_lifecycle_event !== 'start' &&
    isRunningViaTsx;

  if (shouldUseViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    console.warn(
      'Production static directory "dist/" was not found. Run "npm run build" before starting in production mode.'
    );
  }

  return { app, httpServer };
}

const config = getServerConfig();
createServer()
  .then(({ httpServer }) => {
    // Keep-alive timeout > Cloud Run / GFE / VPN proxy idle pool timeout (60s)
    // to prevent premature socket resets and gateway HTML 502 responses.
    httpServer.keepAliveTimeout = 65_000;
    httpServer.headersTimeout = 66_000;
    httpServer.requestTimeout = 120_000;

    httpServer.listen(config.port, '0.0.0.0', () => {
      console.log(`Neuron Mind server listening on http://0.0.0.0:${config.port}`);
    });
  })
  .catch((error) => {
    console.error('Failed to start Neuron Mind server:', error);
    process.exit(1);
  });
