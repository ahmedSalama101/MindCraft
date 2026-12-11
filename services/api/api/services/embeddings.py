"""One provider call, and the one gate that says whether embeddings exist at all.

ADR-0037 settled who pays: the owner's own key (accepted 2026-12-11). It arrives as one environment
variable, and a deployment without it has no embeddings, which search reports as partial. When a
second workspace needs its own key, that becomes a row and this module reads it instead of the
environment; nothing else changes.

The key never appears in a log line, and neither does note text: the only thing this module logs is a
count and a status.
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass

import httpx

log = logging.getLogger(__name__)

DIMENSIONS = 1536
TIMEOUT_SECONDS = 20.0
BATCH = 16


@dataclass(frozen=True)
class Provider:
    name: str
    base_url: str
    model: str
    api_key: str
    dimensions: int


def provider() -> Provider | None:
    """The configured provider, or None. One environment variable decides, and no key means no vectors."""
    key = os.environ.get("EMBEDDING_API_KEY", "").strip()
    if not key:
        return None
    name = os.environ.get("EMBEDDING_PROVIDER", "openai").strip().lower()
    default_url = "https://api.openai.com/v1" if name == "openai" else "https://generativelanguage.googleapis.com/v1beta"
    default_model = "text-embedding-3-large" if name == "openai" else "gemini-embedding-2"
    return Provider(
        name=name,
        base_url=os.environ.get("EMBEDDING_BASE_URL", default_url).rstrip("/"),
        model=os.environ.get("EMBEDDING_MODEL", default_model),
        api_key=key,
        dimensions=int(os.environ.get("EMBEDDING_DIMENSIONS", str(DIMENSIONS))),
    )


def configured() -> bool:
    return provider() is not None


def generation_for(p: Provider) -> str:
    """A name for the vectors one model produces. A different model is a different generation."""
    return f"{p.name}:{p.model}:{p.dimensions}"


def embed(texts: list[str], p: Provider | None = None) -> list[list[float]]:
    """Embed texts in batches. Raises on a provider error: the caller decides whether that is fatal."""
    p = p or provider()
    if p is None:
        raise RuntimeError("No embedding provider is configured")
    out: list[list[float]] = []
    with httpx.Client(timeout=TIMEOUT_SECONDS) as client:
        for start in range(0, len(texts), BATCH):
            batch = texts[start : start + BATCH]
            if p.name == "openai":
                response = client.post(
                    f"{p.base_url}/embeddings",
                    headers={"authorization": f"Bearer {p.api_key}"},
                    json={"model": p.model, "input": batch, "dimensions": p.dimensions},
                )
            else:
                response = client.post(
                    f"{p.base_url}/models/{p.model}:batchEmbedContents",
                    headers={"x-goog-api-key": p.api_key},
                    json={
                        "requests": [
                            {"model": f"models/{p.model}", "content": {"parts": [{"text": text}]}, "outputDimensionality": p.dimensions}
                            for text in batch
                        ]
                    },
                )
            response.raise_for_status()
            body = response.json()
            vectors = (
                [item["embedding"] for item in body.get("data", [])]
                if p.name == "openai"
                else [item["values"] for item in body.get("embeddings", [])]
            )
            for vector in vectors:
                if len(vector) != p.dimensions:
                    raise RuntimeError(f"The provider returned {len(vector)} dimensions, not {p.dimensions}")
                out.append(vector)
    log.info("embedded %d texts with %s", len(out), p.model)
    return out
