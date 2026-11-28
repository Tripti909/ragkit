from fastapi import FastAPI

app = FastAPI(title="RagKit API")


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "ragkit-api"}
