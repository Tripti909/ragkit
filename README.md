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

Then set `GEMINI_API_KEY`, `RAGKIT_DEMO_PASSWORD`, and `RAGKIT_DEMO_TOKEN_SECRET` in
`backend/.env`. Keep all three private and never commit `.env`. Generate a random token
secret locally with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Use a private passphrase of at least 16 characters and a different token secret of at least
32 characters. Gemini uses `gemini-2.5-flash` and `gemini-embedding-001` by default; these
model names and the ChromaDB storage path can be changed through environment settings.
The API starts without Gemini credentials, but Gemini requests require a key. The demo API
fails closed: all `/api/*` endpoints except login require a valid short-lived bearer token.
Gemini's free-tier quotas are controlled by Google and can limit both PDF embeddings and
answer generation. RagKit reports quota/rate-limit failures and does not fabricate answers;
wait for the provider quota to reset before retrying.

### PDF upload and chat

The backend indexes text-based PDFs with Gemini embeddings and stores vectors in the local
ChromaDB collection. Scanned PDFs that require OCR are not supported. The upload limit,
chunk size, overlap, embedding batch size, retrieval count, and minimum similarity are
configurable in `backend/.env.example`.

- `POST /api/documents` — upload one PDF as multipart form data in the `file` field.
- `POST /api/documents` accepts optional multipart `projectId`; `GET /api/documents`
  returns metadata, timestamps, page/chunk counts, and optionally filters on `?projectId=...`.
  Without `projectId`, uploads are associated with the shared demo project.
- `POST /api/documents/{documentId}/reindex` — re-extract the original PDF, regenerate
  embeddings, and replace stale vectors.
- `DELETE /api/documents/{documentId}` — remove document metadata, vectors, and the stored PDF.
  If storage cleanup fails, retry the same request; deletion is safe to retry.
- `POST /api/chat` — send `{"query":"your question"}` and receive an answer, source citations,
  ranked retrieved chunks, the constructed prompt, stage timings, and grounding-check results.
  The optional `topK` field overrides the configured retrieval count.
- `POST /api/auth/token` — exchange the team passphrase for a short-lived bearer token.
  Supply it as `Authorization: Bearer <token>` on every other `/api/*` request.

When retrieved evidence is missing, below the similarity threshold, or Gemini cannot
produce citations that match the retrieved sources, chat returns a grounded-false fallback
instead of an unsupported answer. Grounding checks report evidence threshold, Gemini's
support flag, and citation validity; these are basic checks, not independent factual
verification.

### Shared demo access and deployment

The backend creates a persistent `RagKit Shared Demo` project at startup. Project and
document APIs are protected; new uploads without `projectId` belong to this shared project.
The frontend requests the team passphrase at runtime and keeps its short-lived bearer token
in memory only. Do not put the passphrase or token secret in Vite environment variables or
the frontend bundle.

The frontend is a Render Static Site (`frontend/render.yaml`); the root `render.yaml` defines
the FastAPI service. To deploy the API on Render, create a Blueprint from this repository and
set `GEMINI_API_KEY`, `RAGKIT_DEMO_PASSWORD` (at least 16 characters), and
`RAGKIT_DEMO_TOKEN_SECRET` (at least 32 characters) in the API service's environment.
These are server-side secrets; never add them to the frontend. The blueprint restricts CORS
to `https://ragkit.onrender.com`. Set the frontend's `VITE_API_BASE_URL` to the API service's
HTTPS URL (for example, `https://ragkit-api.onrender.com`) and redeploy the static site.

Render Free is suitable only for a short demo: services may sleep while idle, and their
filesystem is ephemeral, so SQLite data, uploaded PDFs, and Chroma vectors can disappear
after a restart or redeploy. Keep one API instance because the storage stack is not configured
for multi-instance writes. For durable hosting, follow the Azure VM guide in
[deployment/azure/README.md](deployment/azure/README.md) and use persistent disk storage.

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

Authenticate to the API first. The login request is the only unauthenticated API endpoint:

```powershell
$apiUrl = "http://127.0.0.1:8000"
$passphrase = Read-Host "Demo passphrase"
$login = Invoke-RestMethod -Method Post `
  -Uri "$apiUrl/api/auth/token" `
  -ContentType "application/json" `
  -Body (@{ passphrase = $passphrase } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.accessToken)" }
```

Example PowerShell upload from the repository root:

```powershell
curl.exe -H "Authorization: Bearer $($login.accessToken)" `
  -F "file=@C:\path\to\guide.pdf" "$apiUrl/api/documents"
```

Example PowerShell chat request:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "$apiUrl/api/chat" `
  -ContentType "application/json" `
  -Headers $headers `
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
$passphrase = Read-Host "Demo passphrase"
$login = Invoke-RestMethod -Method Post `
  -Uri "$apiUrl/api/auth/token" `
  -ContentType "application/json" `
  -Body (@{ passphrase = $passphrase } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.accessToken)" }
Invoke-RestMethod "$apiUrl/health"
$document = curl.exe -sS `
  -H "Authorization: Bearer $($login.accessToken)" `
  -F "file=@C:\path\to\guide.pdf" "$apiUrl/api/documents" |
  ConvertFrom-Json
$document | Select-Object id, filename, status, pageCount, chunkCount
Invoke-RestMethod -Method Post `
  -Uri "$apiUrl/api/chat" `
  -ContentType "application/json" `
  -Headers $headers `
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
cloud deployment. After Azure deployment, follow the persistence and authenticated endpoint
checks in [deployment/azure/README.md](deployment/azure/README.md), then repeat the PDF/chat
flow using the public service URL.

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
