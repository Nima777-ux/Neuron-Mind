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
  const isAllowedOrigin = (origin: string): boolean =>
    allowedOriginSet.has(origin) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

  app.use('/api', (req, res, next) => {
    res.setHeader('X-Neuron-Api', '1');
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, proxy-revalidate'
    );
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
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

  if (config.nodeEnv !== 'production') {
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
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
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
