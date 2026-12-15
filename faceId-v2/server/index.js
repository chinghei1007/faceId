import express from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.FACEID_PORT || 8001);
const apiPort = port + 1;
const workerEnv = { ...process.env, FACEID_DATA_DIR: path.join(root, 'data'), FACEID_STORAGE_DIR: path.join(root, 'storage') };
fs.mkdirSync(path.join(root, 'data'), { recursive: true }); fs.mkdirSync(path.join(root, 'storage'), { recursive: true });
const python = spawn(process.env.PYTHON || 'python3', ['-m', 'uvicorn', 'app.main:app', '--app-dir', path.join(root, 'backend'), '--host', '127.0.0.1', '--port', String(apiPort)], { cwd: root, stdio: 'inherit', env: workerEnv });
python.on('error', error => console.error('Unable to start FastAPI pipeline:', error.message));

const app = express();
app.use('/api', (req, res) => {
  const headers = { ...req.headers, host: `127.0.0.1:${apiPort}` };
  const upstream = http.request({
    hostname: '127.0.0.1',
    port: apiPort,
    path: req.originalUrl,
    method: req.method,
    headers,
  }, response => {
    res.status(response.statusCode || 502);
    Object.entries(response.headers).forEach(([name, value]) => {
      if (value !== undefined) res.setHeader(name, value);
    });
    response.pipe(res);
  });
  upstream.on('error', error => {
    if (!res.headersSent) res.status(503).json({ detail: error.message });
    else res.end();
  });
  req.pipe(upstream);
});
const dist = path.join(root, 'dist');
if (fs.existsSync(dist)) { app.use(express.static(dist)); app.get('/{*splat}', (_req, res) => res.sendFile(path.join(dist, 'index.html'))); }
const server = app.listen(port, '127.0.0.1', () => console.log(`faceId-v2 running at http://127.0.0.1:${port}`));
function stop() { server.close(); python.kill('SIGTERM'); }
process.on('SIGINT', stop); process.on('SIGTERM', stop);
