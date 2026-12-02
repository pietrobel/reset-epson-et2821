import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createEepromBackup,
  readPrinterViaWifi,
  resetPrinterViaWifi,
} from './src/server/epsonProtocol.ts';
import {
  buildLocalNodeAppSource,
  buildWindowsLauncherCmdSource,
} from './src/shared/localInstallers.ts';
import type { PrinterDiagnostics } from './src/types/printer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number.parseInt(process.env.PORT || '3000', 10);

  app.use(express.json({ limit: '256kb' }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'usb=(self)');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'epson-et2821-service' });
  });

  app.post('/api/printer/wifi/read', async (req, res) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip : '';
    const result = await readPrinterViaWifi(ip);
    if (!result.ok) {
      res.status(result.errorCode === 'INVALID_IP' ? 400 : 502).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/printer/wifi/reset', async (req, res) => {
    const ip = typeof req.body?.ip === 'string' ? req.body.ip : '';
    const confirmedPhysicalPad = req.body?.confirmedPhysicalPad === true;
    const backupDownloaded = req.body?.backupDownloaded === true;
    const confirmationText =
      typeof req.body?.confirmationText === 'string' ? req.body.confirmationText : '';

    const result = await resetPrinterViaWifi({
      ip,
      confirmedPhysicalPad,
      backupDownloaded,
      confirmationText,
    });

    if (!result.ok) {
      const status =
        result.errorCode === 'SAFETY_INTERLOCK_LOCKED' ||
        result.errorCode === 'CONFIRMATION_PHRASE_MISMATCH' ||
        result.errorCode === 'MODEL_MISMATCH_ABORT'
          ? 400
          : 502;
      res.status(status).json(result);
      return;
    }

    res.json(result);
  });

  app.post('/api/printer/backup', (req, res) => {
    const diagnostics = req.body?.diagnostics as PrinterDiagnostics | undefined;
    if (!diagnostics || typeof diagnostics.model !== 'string' || !diagnostics.mainPad) {
      res.status(400).json({ ok: false, errorMessage: 'Dati diagnostici non validi per il backup.' });
      return;
    }
    const backup = createEepromBackup(diagnostics);
    res.json({ ok: true, backup });
  });

  app.get('/api/printer/local-script', (_req, res) => {
    const scriptContent = `#!/usr/bin/env node
// Strumento locale sicuro di diagnostica Epson ET-2821 (solo Node.js built-in, zero dipendenze esterne)
// Uso: node epson-et2821-wifi-tool.mjs 192.168.1.50
import http from 'node:http';
import net from 'node:net';

const ip = process.argv[2];
if (!ip || !/^(\\d{1,3}\\.){3}\\d{1,3}$/.test(ip)) {
  console.error('Uso: node epson-et2821-wifi-tool.mjs <IP_STAMPANTE>');
  process.exit(1);
}

console.log('Verifica stampante Epson su LAN:', ip);
http.get({ host: ip, port: 80, path: '/PRESENTATION/HTML/TOP/PRTINFO.HTML', timeout: 3000 }, (r) => {
  let body = '';
  r.on('data', (c) => { body += c.toString('utf8'); });
  r.on('end', () => {
    const model = /ET-\\d{4}[^<]*/i.exec(body)?.[0] || 'Non rilevato da WebUI';
    console.log('HTTP 80 WebUI -> Modello:', model);
  });
}).on('error', () => console.log('HTTP 80 non disponibile.'));

const sock = new net.Socket();
sock.setTimeout(3000);
sock.connect(9100, ip, () => {
  const init = Buffer.from('\\x1b\\x01@EJL 1284.4\\n@EJL     \\n', 'ascii');
  const enter = Buffer.from([0x1b, 0x28, 0x52, 0x08, 0x00, 0x00, 0x52, 0x45, 0x4d, 0x4f, 0x54, 0x45, 0x31]);
  const st = Buffer.from('ST\\x02\\x00\\x00\\x01', 'ascii');
  const exit = Buffer.from([0x1b, 0x00, 0x00, 0x00]);
  sock.write(Buffer.concat([init, enter, st, exit]));
  setTimeout(() => { sock.end(); }, 1000);
});
sock.on('data', (d) => console.log('TCP 9100 Risposta:', d.toString('ascii').replace(/[^\\x20-\\x7e]/g, ' ')));
sock.on('error', (e) => console.error('Errore TCP 9100:', e.message));
`;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="epson-et2821-wifi-tool.mjs"');
    res.send(scriptContent);
  });

  app.get('/api/printer/download-windows', (_req, res) => {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="Epson-ET2821-Service.cmd"');
    res.send(buildWindowsLauncherCmdSource());
  });

  app.get('/api/printer/download-node', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="epson-et2821-service.mjs"');
    res.send(buildLocalNodeAppSource());
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*splat', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
