import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createApiApp } from './server/app.ts';
import { buildPublicStatus, getServerConfig } from './server/config.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const cfg = getServerConfig();
  const app = createApiApp();

  // Vite middleware in development, static compiled assets in production
  const isProd = cfg.nodeEnv === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  // Centralized error handler (never leaks internal stack traces)
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'invalid_json', message: 'Malformed JSON body.' });
        return;
      }
      console.error('[server] unhandled error:', err.message);
      res.status(err.status && err.status >= 400 ? err.status : 500).json({
        error: 'internal_error',
        message: 'An unexpected server error occurred.',
      });
    },
  );

  app.listen(cfg.port, '0.0.0.0', () => {
    console.log(
      `[myboo-server] listening on http://localhost:${cfg.port} (mode=${buildPublicStatus(cfg).mode})`,
    );
  });
}

startServer().catch((err) => {
  console.error('[myboo-server] failed to start:', err);
  process.exit(1);
});
