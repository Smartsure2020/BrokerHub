import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { apiRouter } from './routes/apiRouter.js';
import { db } from './db.js';
import { AuthenticatedRequest } from './auth.js';

const CORRELATION_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

function storageIsWritable(): boolean {
  try {
    fs.accessSync(path.dirname(db.dataFilePath), fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export async function createBrokerProApp(options: { frontend?: boolean } = {}) {
  const app = express();
  const production = process.env.NODE_ENV === 'production';
  app.disable('x-powered-by');
  if (production) app.set('trust proxy', 1);

  app.use((request: Request, response: Response, next: NextFunction) => {
    const supplied = request.headers['x-correlation-id'];
    const correlationId = typeof supplied === 'string' && CORRELATION_PATTERN.test(supplied)
      ? supplied
      : `COR-${crypto.randomUUID()}`;
    (request as AuthenticatedRequest).correlationId = correlationId;
    response.setHeader('X-Correlation-Id', correlationId);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('X-Frame-Options', 'DENY');
    if (production) {
      response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: https:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'");
    }
    next();
  });

  app.use('/api', (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_request, response) => response.json({ status: 'ok' }));
  app.get('/api/readiness', (_request, response) => {
    const checks = {
      storageWritable: storageIsWritable(),
      platformCredentialConfigured: Boolean(process.env.BROKERPRO_PLATFORM_PASSWORD),
      brokerageAdminCredentialConfigured: db.hasCredentialedBrokerageAdmin() || Boolean(process.env.BROKERPRO_BOOTSTRAP_ADMIN_PASSWORD),
      connectorsFailClosedByDefault: !process.env.BROKERPRO_CONNECTOR_KEY,
    };
    const ready = checks.storageWritable && checks.platformCredentialConfigured && checks.brokerageAdminCredentialConfigured;
    response.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'configuration-required', checks });
  });
  app.get('/api/version', (_request, response) => response.json({
    application: 'BrokerPro SA',
    phase: '5',
    commit: process.env.APP_COMMIT_SHA || process.env.RAILWAY_GIT_COMMIT_SHA || 'development',
  }));

  app.use('/api', apiRouter);
  app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (!error) return next();
    if (error instanceof SyntaxError) {
      response.status(400).json({ error: 'Invalid JSON', message: 'The request body contains invalid JSON.', status: 400 });
      return;
    }
    next(error);
  });

  if (options.frontend) {
    if (!production) {
      const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (_request, response) => response.sendFile(path.join(distPath, 'index.html')));
    }
  }

  return app;
}
