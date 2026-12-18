import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createServer as createViteServer } from 'vite';
import { phase1Router } from './src/routes/phase1.routes.ts';
import { cargoRouter } from './src/routes/cargo.routes.ts';
import { erpModulesRouter } from './src/routes/erpModules.routes.ts';
import { whatsappApiRouter, whatsappWebhookRouter } from './src/routes/whatsapp.routes.ts';
import { desktopSyncRouter } from './src/routes/desktopSync.routes.ts';
import { broadcastDesktopSyncEvent } from './src/services/desktopSync.service.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const isProd = process.env.NODE_ENV === 'production';

// Security headers: explicit CSP, HSTS, Referrer-Policy, COOP for Google Sign-In popup, and AI Studio frame ancestors
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: isProd
          ? [
              "'self'",
              'https://apis.google.com',
              'https://accounts.google.com',
              'https://www.gstatic.com',
            ]
          : [
              "'self'",
              "'unsafe-inline'",
              'https://apis.google.com',
              'https://accounts.google.com',
              'https://www.gstatic.com',
            ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: [
          "'self'",
          'https://*.googleapis.com',
          'https://securetoken.googleapis.com',
          'https://identitytoolkit.googleapis.com',
          'https://*.firebaseio.com',
          'https://accounts.google.com',
        ],
        frameSrc: [
          "'self'",
          'https://*.firebaseapp.com',
          'https://accounts.google.com',
        ],
        frameAncestors: [
          "'self'",
          'https://aistudio.google.com',
          'https://*.aistudio.google.com',
          'https://*.google.com',
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    xFrameOptions: false,
    hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
  })
);

// Explicit CORS allowlist (never wildcard on authenticated routes; null origin permitted strictly without credentials for Electron file:// desktop app using Bearer tokens)
app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    if (!origin) {
      return callback(null, { origin: true, credentials: true });
    }
    if (origin === 'null') {
      return callback(null, { origin: 'null', credentials: false });
    }
    const allowedHostPatterns = [
      /^https?:\/\/localhost(:\d+)?$/,
      /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
      /^https:\/\/[a-z0-9-]+\.run\.app$/,
      /^https:\/\/[a-z0-9-]+\.aistudio\.google\.com$/,
    ];
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && origin.startsWith(appUrl.replace(/\/$/, ''))) {
      return callback(null, { origin: true, credentials: true });
    }
    if (allowedHostPatterns.some((re) => re.test(origin))) {
      return callback(null, { origin: true, credentials: true });
    }
    return callback(new Error('Origin not allowed by CORS'));
  })
);

app.use(
  express.json({
    limit: '3mb',
    verify: (req, _res, buf) => {
      if ((req as express.Request).originalUrl.startsWith('/webhook/whatsapp')) {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      }
    },
  })
);

// Global, auth, and public tracking rate limiters
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication requests. Try again shortly.' },
});

const publicLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many public lookup requests. Please wait and retry.' },
});

const webhookLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook requests.' },
});

app.use('/api', apiLimiter);
app.use('/api/auth', authLimiter);
app.use('/api/public', publicLookupLimiter);
app.use('/webhook/whatsapp', webhookLimiter);

// Broadcast real-time SSE refresh signals to connected Windows Desktop apps after successful writes
app.use('/api', (req, res, next) => {
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && !req.path.startsWith('/desktop/sync')) {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        const entityType = req.path.includes('/shipments')
          ? 'shipment'
          : req.path.includes('/expenses')
          ? 'expense'
          : req.path.includes('/invoices') || req.path.includes('/payments')
          ? 'payment'
          : req.path.includes('/manifests')
          ? 'manifest'
          : req.path.includes('/passenger-tickets')
          ? 'ticket'
          : req.path.includes('/settings') || req.path.includes('/branches')
          ? 'settings'
          : 'shipment';
        broadcastDesktopSyncEvent({
          entityType,
          action: req.method,
          branchId: null,
          recordId: null,
        });
      }
    });
  }
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    mode: 'online-postgresql',
    phase: 2,
    timestamp: new Date().toISOString(),
  });
});

app.use(whatsappWebhookRouter);
app.use('/api', phase1Router);
app.use('/api', cargoRouter);
app.use('/api', erpModulesRouter);
app.use('/api', whatsappApiRouter);
app.use('/api', desktopSyncRouter);

// Sanitized API error fallback (never expose stack traces or framework internals)
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request payload.' });
      return;
    }
    if (err instanceof Error && err.message === 'Origin not allowed by CORS') {
      res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
      return;
    }
    console.error('Unhandled Express error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
);

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GALEYR Cargo ERP Server (Online PostgreSQL · Phase 1) running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
