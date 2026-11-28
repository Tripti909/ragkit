# RagKit

RagKit is a visual builder for creating and running Retrieval-Augmented Generation (RAG) applications.

## Backend

The backend API is in `backend/`. Python 3.11 or newer is required.

```powershell
cd backend
python -m pip install -e .
python -m uvicorn app.main:app --reload
```

Verify the service at <http://127.0.0.1:8000/health>. Interactive API documentation is available at <http://127.0.0.1:8000/docs>.

On first startup, the backend creates the SQLite metadata database under `backend/data/`.
To configure Gemini and ChromaDB, copy the example file from the `backend/` directory:

```powershell
cd backend
Copy-Item .env.example .env
```

Then set `GEMINI_API_KEY` in `backend/.env`. Gemini uses `gemini-2.5-flash` and
`gemini-embedding-001` by default; these model names and the ChromaDB storage path can be
changed through environment settings. The key stays in the ignored `.env` file and should
never be committed. The API can start without a Gemini key, but Gemini requests require one.

### PDF upload and chat

The backend indexes text-based PDFs with Gemini embeddings and stores vectors in the local
ChromaDB collection. Scanned PDFs that require OCR are not supported. The upload limit,
chunk size, overlap, embedding batch size, retrieval count, and minimum similarity are
configurable in `backend/.env.example`.

- `POST /api/documents` — upload one PDF as multipart form data in the `file` field.
- `POST /api/documents` accepts optional multipart `projectId`; `GET /api/documents`
  returns metadata, timestamps, page/chunk counts, and optionally filters on `?projectId=...`.
- `POST /api/documents/{documentId}/reindex` — re-extract the original PDF, regenerate
  embeddings, and replace stale vectors.
- `DELETE /api/documents/{documentId}` — remove document metadata, vectors, and the stored PDF.
  If storage cleanup fails, retry the same request; deletion is safe to retry.
- `POST /api/chat` — send `{"query":"your question"}` and receive an answer, source citations,
  ranked retrieved chunks, the constructed prompt, stage timings, and grounding-check results.
  The optional `topK` field overrides the configured retrieval count.

When retrieved evidence is missing, below the similarity threshold, or Gemini cannot
produce citations that match the retrieved sources, chat returns a grounded-false fallback
instead of an unsupported answer. Grounding checks report evidence threshold, Gemini's
support flag, and citation validity; these are basic checks, not independent factual
verification.

### Render demo deployment

The root `render.yaml` defines a free Render web service for the API. In Render, create a
Blueprint from this repository and provide these prompted environment variables:

- `GEMINI_API_KEY` — your Gemini key. Enter it in Render's environment-variable prompt;
  never add it to `render.yaml` or Git.
- `CORS_ORIGINS` — a JSON array containing the exact deployed frontend origin, for example
  `["https://your-ragkit-ui.example"]`. Use `[]` until a frontend origin is available.

The service exposes `/health`, `/docs`, and `/openapi.json`. After deployment, set the
service URL and frontend URL in PowerShell, then smoke-test health, project CRUD, and CORS:

```powershell
$apiUrl = "https://YOUR-SERVICE.onrender.com"
$frontendOrigin = "https://YOUR-FRONTEND.example"
Invoke-RestMethod "$apiUrl/health"
Invoke-RestMethod "$apiUrl/openapi.json" | Out-Null
$project = Invoke-RestMethod -Method Post `
  -Uri "$apiUrl/api/projects" `
  -ContentType "application/json" `
  -Body '{"name":"Deployment smoke test"}'
Invoke-RestMethod -Method Delete -Uri "$apiUrl/api/projects/$($project.id)"
Invoke-WebRequest -Method Options `
  -Uri "$apiUrl/api/projects" `
  -Headers @{
    Origin = $frontendOrigin
    "Access-Control-Request-Method" = "POST"
  } | Select-Object -ExpandProperty Headers
```

**Storage limitation:** the free Render service has an ephemeral filesystem and spins down
when idle. SQLite data, Chroma vectors, and uploaded PDFs can be lost on spin-down, restart,
or redeploy. This setup is for a temporary demo, not durable project data. Render Free does
not support persistent disks; durable local-file storage requires a paid service with a
persistent disk, or a separately designed external database/vector/file-storage setup.
The API uses disk-backed SQLite and Chroma locally, but do not treat the free deployment as
persistent.

### Projects and knowledge-base lifecycle

- `POST /api/projects` — create a project with `{"name":"Support","description":"..."}`.
- `GET /api/projects` and `GET /api/projects/{projectId}` — list projects and resource counts,
  or get one project.
- `PATCH /api/projects/{projectId}` — update `name` and/or `description`.
- `DELETE /api/projects/{projectId}` — delete an empty project. It returns `409` while the
  project has documents or pipelines; delete those resources first.
- `DELETE /api/pipelines/{pipelineId}` — delete a pipeline and its execution history. Active
  pipelines cannot be deleted.

Set `projectId` when saving a pipeline to associate it with a project. Document and pipeline
responses include their project association. Gemini credentials remain server-side in the
ignored `backend/.env`; API responses never include the key.

Example PowerShell upload from the repository root:

```powershell
curl.exe -F "file=@C:\path\to\guide.pdf" http://127.0.0.1:8000/api/documents
```

Example PowerShell chat request:

```powershell
Invoke-RestMethod -Method Post `
  -Uri http://127.0.0.1:8000/api/chat `
  -ContentType "application/json" `
  -Body '{"query":"What does the guide say?"}'
```

### Final verification and demo checklist

Run the backend regression suite from the repository root. Tests use temporary SQLite and
Chroma stores and mocked Gemini calls; they do not need your API key or make paid requests.

```powershell
backend\.venv\Scripts\python.exe -m unittest discover -s backend\tests
```

For a live local demo, start the API as shown above, then upload a text-based PDF and ask a
question supported by its contents:

```powershell
$apiUrl = "http://127.0.0.1:8000"
Invoke-RestMethod "$apiUrl/health"
$document = curl.exe -sS -F "file=@C:\path\to\guide.pdf" "$apiUrl/api/documents" |
  ConvertFrom-Json
$document | Select-Object id, filename, status, pageCount, chunkCount
Invoke-RestMethod -Method Post `
  -Uri "$apiUrl/api/chat" `
  -ContentType "application/json" `
  -Body '{"query":"What does the guide say about setup?"}' |
  ConvertTo-Json -Depth 8
```

Check that the chat response includes `grounded`, `citations`, `retrievedChunks` (including
filename, page number, score, and rank), `prompt`, `timings`, and `groundingChecks`. Then ask
a question clearly unrelated to the uploaded PDF. If retrieval finds no sufficiently similar
evidence, the expected response is `grounded: false`, the standard fallback answer, and no
citations. Grounding is threshold-based, so choose a question that does not overlap with the
document.

The automated suite also checks a PDF indexed into a real temporary Chroma collection,
successful retrieval/citation, the unsupported-evidence fallback, missing-key and Gemini
generation error responses, and vector-database failure handling. It does not test the live
Render deployment; after deploying, run the Render health/OpenAPI and CORS smoke tests above,
then repeat the PDF/chat flow using the public service URL. Free Render storage is ephemeral,
so use a fresh demo upload after a restart or redeploy.

### Workflow pipeline execution

The backend validates and executes these workflow node types: Document Loader, Text Splitter,
Embedding Generator, Vector Database, Retriever (`semantic_retriever`), Prompt Template, LLM,
and Chat Output. It rejects cyclic graphs and invalid node configuration before saving or
running them. Other node types in the schema are not executable yet.

- `POST /api/pipelines/validate` — validate a pipeline and receive its execution order.
- `POST /api/pipelines` — save a valid pipeline definition.
- `POST /api/pipelines/{pipelineId}/run` — run a saved pipeline with `{"inputs":{"query":"..."}}`.
- `POST /api/pipelines/{pipelineId}/run/stream` — stream its node lifecycle events as Server-Sent Events.
- `GET /api/executions/{executionId}` — retrieve its saved final output and per-node trace.
- `POST /api/chat` accepts an optional `pipelineId`; when provided, its response includes the
  pipeline trace. `POST /api/chat/stream` streams the same workflow-backed chat events.

The stream emits `execution`, `node`, `complete`, or `error` events. Node events include
pending/running/completed/failed/skipped states, duration, input/output previews, timestamps,
and errors. Events are also persisted, so the execution endpoint can be polled while a run
is active. Large document lists and embedding vectors are summarized; trace strings are
capped at 4,000 characters, except constructed prompts which are capped at 20,000, to keep
SQLite records bounded. `timeoutSeconds` is checked between nodes and after each node
finishes; it does not interrupt a Gemini request already in progress.

### Pipeline JSON contract

Pipelines use schema version `1.0`. Nodes contain an `id`, a supported `type`, a `config` object, and an `x`/`y` canvas `position`. Edges connect node IDs with `source` and `target`; React Flow handle IDs are optional. `executionSettings` currently supports `timeoutSeconds` and `failFast`.

```json
{
  "id": "support-rag",
  "name": "Support RAG",
  "projectId": "optional-project-uuid",
  "schemaVersion": "1.0",
  "revision": 1,
  "nodes": [
    {
      "id": "documents",
      "type": "document_loader",
      "config": {},
      "position": { "x": 80, "y": 120 }
    },
    {
      "id": "answer",
      "type": "chat_output",
      "config": {},
      "position": { "x": 360, "y": 120 }
    }
  ],
  "edges": [
    { "id": "documents-answer", "source": "documents", "target": "answer" }
  ],
  "executionSettings": { "timeoutSeconds": 300, "failFast": true }
}
```
