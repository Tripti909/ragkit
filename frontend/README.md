# ragKit frontend

The frontend is a React, TypeScript, and Vite application. It includes a
dashboard shell, a light/dark theme toggle, and an editable React Flow canvas
foundation for the workflow builder.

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
