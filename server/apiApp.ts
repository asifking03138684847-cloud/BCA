import express from 'express';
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
} from './downloadManager.ts';
import {isValidWorkspaceId, verifyMediaToken} from './security.ts';

function getWorkspaceId(req: express.Request): string | null {
  const headerVal = req.header('X-Workspace-Id');
  if (isValidWorkspaceId(headerVal)) return headerVal;
  return null;
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({limit: '64kb'}));

  // Security headers (do not set X-Frame-Options because preview runs in an iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'Burhan Computer Academy Pishin Downloader',
      runtime: process.env.VERCEL === '1' ? 'vercel-serverless' : 'node-server',
    });
  });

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

  app.post('/api/downloads', async (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 200) : undefined;
    try {
      if (process.env.VERCEL === '1') {
        const inspected = await inspectMediaUrl(url);
        if (!inspected.directDownloadAllowed || inspected.mediaType === 'platform' || inspected.mediaType === 'unsupported') {
          res.status(400).json({error: inspected.notice || 'Direct download is not available for this URL.'});
          return;
        }
        res.status(409).json({
          error:
            'On Vercel serverless hosting, use direct browser save instead of a background server queue.',
          directUrl: inspected.url,
          filename: title || inspected.title,
        });
        return;
      }

      const job = await startDownloadJob(workspaceId, url, title);
      res.status(201).json(job);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to start download.';
      res.status(400).json({error: message});
    }
  });

  app.get('/api/downloads', (req, res) => {
    const workspaceId = getWorkspaceId(req);
    if (!workspaceId) {
      res.status(400).json({error: 'Missing valid workspace identifier.'});
      return;
    }
    res.json({downloads: listJobsForWorkspace(workspaceId)});
  });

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

  return app;
}
