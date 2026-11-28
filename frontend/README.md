# ragKit frontend

The frontend is a React, TypeScript, and Vite application. It includes a
dashboard, local project management, a Knowledge Base preview, a light/dark
theme toggle, and an editable React Flow canvas.

## Preview data and backend status

Project create, rename, duplicate, and delete actions are stored in this
browser's local storage. Dashboard runs and Knowledge Base documents are
illustrative sample data. PDFs selected in the upload area remain in page
memory; uploads, document indexing, and project APIs are not connected to the
backend yet.

## Run locally

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Set `VITE_API_BASE_URL` in `.env` to the FastAPI server URL when the backend is
available. The shared API helper is in `src/lib/api.ts`.

## Validate

```powershell
npm run lint
npm run build
```
