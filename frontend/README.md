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

## Deploy the static demo to Render

The standalone [`render.yaml`](./render.yaml) deploys only the frontend, so it
does not expose the backend's unauthenticated write endpoints. In Render, create
a Blueprint from this repository and set the Blueprint file path to
`frontend/render.yaml`. The site builds from the `frontend/` directory and
rewrites application routes to `index.html`.

The deployment uses sample projects, documents, and chat data. Do not set
`VITE_API_BASE_URL` to a public API until that API has appropriate access
controls and durable storage. The UI currently does not make live API requests.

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
