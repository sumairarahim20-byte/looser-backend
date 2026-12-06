import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { env, hasCloudinary } from './config/env.js';
import { adminRouter } from './routes/admin.js';
import { assistantRouter } from './routes/assistant.js';
import { authRouter } from './routes/auth.js';
import { bookingsRouter } from './routes/bookings.js';
import { eventsRouter } from './routes/events.js';
import { notificationsRouter } from './routes/notifications.js';
import { paymentsRouter } from './routes/payments.js';
import { providersRouter } from './routes/providers.js';
import { reviewsRouter } from './routes/reviews.js';
import { servicesRouter } from './routes/services.js';
import { trackRouter } from './routes/track.js';
import { SAHULAT_FAQS } from './seed/seedData.js';
import { LOCAL_UPLOADS_DIR } from './services/cloudinary.js';
import { isMongoConnected } from './services/store.js';

export function createBackendApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        const allowed = new Set(env.clientOrigins);
        if (env.appUrl) {
          try {
            allowed.add(new URL(env.appUrl).origin);
          } catch {
            // ignore malformed APP_URL
          }
        }
        if (allowed.has(origin) || origin.endsWith('.run.app') || origin.endsWith('.vercel.app')) {
          callback(null, true);
          return;
        }
        callback(new Error('CORS origin denied'));
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      service: 'sahulat-api',
      database: isMongoConnected() ? 'mongodb' : 'local-persistent-json',
      storage: hasCloudinary ? 'cloudinary' : 'local-uploads',
      realtime: 'http-polling',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/policies/faqs', (_req, res) => {
    res.json({ success: true, faqs: SAHULAT_FAQS });
  });

  app.get('/api/uploads/:filename', (req, res) => {
    const filename = path.basename(String(req.params.filename || ''));
    if (!filename || filename.startsWith('.')) {
      res.status(400).json({ success: false, message: 'Invalid filename.' });
      return;
    }

    const resolved = path.resolve(LOCAL_UPLOADS_DIR, filename);
    if (!resolved.startsWith(LOCAL_UPLOADS_DIR + path.sep)) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }

    if (fs.existsSync(resolved)) {
      res.sendFile(resolved);
      return;
    }

    if (filename.startsWith('sample-')) {
      const safeLabel = filename.replace(/[^a-zA-Z0-9._-]/g, '');
      res.setHeader('Content-Type', 'image/svg+xml');
      res.send(
        `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="380" viewBox="0 0 640 380">` +
          `<rect width="640" height="380" rx="18" fill="#F7F7FB" stroke="#ECECF4" stroke-width="2"/>` +
          `<rect x="36" y="36" width="568" height="64" rx="12" fill="#605BFF"/>` +
          `<text x="60" y="75" fill="#FFFFFF" font-family="sans-serif" font-size="22" font-weight="bold">SAHULAT VERIFICATION CREDENTIAL</text>` +
          `<rect x="36" y="128" width="160" height="190" rx="12" fill="#ECECF4"/>` +
          `<circle cx="116" cy="198" r="34" fill="#CBD5E1"/>` +
          `<rect x="70" y="246" width="92" height="44" rx="12" fill="#CBD5E1"/>` +
          `<text x="224" y="164" fill="#030229" font-family="sans-serif" font-size="18" font-weight="bold">Verified Synthetic Document</text>` +
          `<text x="224" y="198" fill="#6B7280" font-family="monospace" font-size="14">${safeLabel}</text>` +
          `<text x="224" y="236" fill="#16A34A" font-family="sans-serif" font-size="15" font-weight="bold">Status: Ready for Admin Inspection</text>` +
          `<rect x="224" y="264" width="350" height="54" rx="10" fill="#FFFFFF" stroke="#ECECF4"/>` +
          `<text x="242" y="296" fill="#4B5563" font-family="sans-serif" font-size="13">FemHack 2026 Synthetic Sahulat Data Pack</text>` +
        `</svg>`
      );
      return;
    }

    res.status(404).json({ success: false, message: 'Document not found.' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/providers', providersRouter);
  app.use('/api/services', servicesRouter);
  app.use('/api/bookings', bookingsRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/reviews', reviewsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/events', eventsRouter);
  app.use('/api/track', trackRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/assistant', assistantRouter);

  app.use((err, _req, res, _next) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(400).json({ success: false, message });
  });

  return app;
}
