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
- `GET /api/documents` — list indexed PDF metadata.
- `POST /api/chat` — send `{"query":"your question"}` and receive an answer, source citations,
  and retrieved chunks. The optional `top_k` field overrides the configured retrieval count.

When retrieved evidence is missing, below the similarity threshold, or Gemini cannot
produce citations that match the retrieved sources, chat returns a grounded-false fallback
instead of an unsupported answer. The current grounding check is a basic model-supported
check, not independent factual verification.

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

### Pipeline JSON contract

Pipelines use schema version `1.0`. Nodes contain an `id`, a supported `type`, a `config` object, and an `x`/`y` canvas `position`. Edges connect node IDs with `source` and `target`; React Flow handle IDs are optional. `executionSettings` currently supports `timeoutSeconds` and `failFast`.

```json
{
  "id": "support-rag",
  "name": "Support RAG",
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
