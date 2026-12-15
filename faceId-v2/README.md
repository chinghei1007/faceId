# faceId v2

Standalone vanilla Vite client for the local face index. It uses the same persisted FastAPI pipeline as the original implementation, including deterministic mock detection, optional InsightFace inference, embeddings, clustering, crops, job progress, review corrections, and retries.

## Run

```bash
npm install
npm run build
node server/index.js
```

The server starts the bundled FastAPI worker from `faceId-v2/backend` on an internal port, proxies `/api/*`, and serves the built v2 client on `http://127.0.0.1:8001`. Import a folder from the UI. Photos, face detections, embeddings, identities, crops, audit corrections, and job state are stored under `faceId-v2/data` and `faceId-v2/storage`, separate from v1.

Set `FACEID_MODEL_PROVIDER=insightface` to use InsightFace when its optional dependencies and model are installed. The default deterministic provider keeps local development reproducible.
