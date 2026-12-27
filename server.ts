import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  cancelJob,
  cleanupWorkspaceTemp,
  deleteJob,
  getJobById,
  getSerializedJob,
  getStorageInfoForWorkspace,
  inspectMediaUrl,
  listJobsForWorkspace,
  pauseJob,
  resumeJob,
  retryJob,
  startDownloadJob,
  streamJobFile,
} from './server/downloadManager.ts';
import {isValidWorkspaceId, verifyMediaToken} from './server/security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getWorkspaceId(req: express.Request): string | null {
  const headerVal = req.header('X-Workspace-Id');
  if (isValidWorkspaceId(headerVal)) return headerVal;
  return null;
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({limit: '64kb'}));

  // Security headers (never set X-Frame-Options because app renders inside AI Studio iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ok: true, app: 'Burhan Computer Academy Pishin Downloader'});
  });

  // Inspect & validate media URL
  app.post('/api/inspect', async (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    try {
      const info = await inspectMediaUrl(url);
      res.json(info);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to inspect this URL.';
      res.status(400).json({error: message});
    }
  });

  // Start authorized direct media download
  app.post('/api/downloads', async (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 200) : undefined;
    try {
      const job = await startDownloadJob(workspaceId, url, title);
      res.status(201).json(job);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to start download.';
      res.status(400).json({error: message});
    }
  });

  // List active & completed server jobs for this workspace
  app.get('/api/downloads', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    res.json({downloads: listJobsForWorkspace(workspaceId)});
  });

  // Get single job status
  app.get('/api/downloads/:id', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const job = getSerializedJob(req.params.id, workspaceId);
    if (!job) {
      res.status(404).json({error: 'Download job not found.'});
      return;
    }
    res.json(job);
  });

  // Pause
  app.post('/api/downloads/:id/pause', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const job = pauseJob(req.params.id, workspaceId);
    if (!job) {
      res.status(404).json({error: 'Download job not found.'});
      return;
    }
    res.json(job);
  });

  // Resume
  app.post('/api/downloads/:id/resume', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const job = resumeJob(req.params.id, workspaceId);
    if (!job) {
      res.status(404).json({error: 'Download job not found.'});
      return;
    }
    res.json(job);
  });

  // Retry
  app.post('/api/downloads/:id/retry', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const job = retryJob(req.params.id, workspaceId);
    if (!job) {
      res.status(404).json({error: 'Download job not found.'});
      return;
    }
    res.json(job);
  });

  // Cancel
  app.post('/api/downloads/:id/cancel', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const job = cancelJob(req.params.id, workspaceId);
    if (!job) {
      res.status(404).json({error: 'Download job not found.'});
      return;
    }
    res.json(job);
  });

  // Delete temporary file & job record
  app.delete('/api/downloads/:id', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const ok = deleteJob(req.params.id, workspaceId);
    if (!ok) {
      res.status(404).json({error: 'Download job not found.'});
      return;
    }
    res.json({ok: true});
  });

  // Stream completed file using HMAC-signed token (supports Range for media seeking)
  app.get('/api/downloads/:id/file', (req, res) => {
    const job = getJobById(req.params.id);
    if (!job) {
      res.status(404).json({error: 'File not found.'});
      return;
    }
    const token = typeof req.query.token === 'string' ? req.query.token : undefined;
    const headerWs = getWorkspaceId(req);
    const authorized =
      (headerWs && headerWs === job.workspaceId) ||
      verifyMediaToken(job.id, job.workspaceId, token);

    if (!authorized) {
      res.status(403).json({error: 'Unauthorized file access.'});
      return;
    }

    const inline = req.query.inline === '1' && req.query.download !== '1';
    streamJobFile(job, req, res, inline);
  });

  // Storage info & cleanup scoped strictly to this workspace's temporary app files
  app.get('/api/storage/info', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    res.json(getStorageInfoForWorkspace(workspaceId));
  });

  app.post('/api/storage/cleanup', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    res.json(cleanupWorkspaceTemp(workspaceId));
  });

  // Mount Vite middleware in dev, static dist in production
  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Burhan Computer Academy Pishin Downloader running on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
