"""Replaceable BGE-small embedding provider abstraction with thread-safe LRU/TTL caching."""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from app.core.config import Settings
from app.core.retrieval_utils import (
    BGE_SMALL_DIMENSIONS,
    BGE_SMALL_LICENSE,
    BGE_SMALL_MAX_SEQ_TOKENS,
    BGE_SMALL_MODEL_ID,
    BGE_SMALL_QUERY_INSTRUCTION,
    compute_text_sha256,
    format_bge_query,
    l2_normalize,
)


class EmbeddingProviderError(Exception):
    """Typed error raised when an embedding runtime or model weights are unavailable."""

    def __init__(self, *, code: str, message: str, status_code: int = 503) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class EmbeddingProviderProtocol(Protocol):
    """Replaceable interface for dense scientific text embedding providers."""

    provider_name: str
    model_id: str
    dimensions: int
    max_seq_tokens: int
    license_name: str

    def embed_passages(self, texts: Sequence[str]) -> list[list[float]]:
        """Encode document passages/chunks into L2-normalized dense vectors."""

    def embed_queries(self, queries: Sequence[str]) -> list[list[float]]:
        """Encode retrieval queries (applying query instruction if required by model)."""


@dataclass(frozen=True, slots=True)
class EmbeddingBatchResult:
    vectors: list[list[float]]
    cache_hits: int
    cache_misses: int


class EmbeddingLRUCache:
    """Thread-safe bounded LRU + TTL cache keyed by (model_id, kind, sha256(text))."""

    def __init__(self, *, max_entries: int = 2048, ttl_seconds: int = 3600) -> None:
        self._max_entries = max(1, max_entries)
        self._ttl_seconds = max(0, ttl_seconds)
        self._lock = threading.Lock()
        self._store: OrderedDict[str, tuple[float, list[float]]] = OrderedDict()
        self.hits = 0
        self.misses = 0

    @staticmethod
    def make_key(*, model_id: str, kind: str, text: str) -> str:
        return f"{model_id}:{kind}:{compute_text_sha256(text)}"

    def get(self, key: str) -> list[float] | None:
        if self._ttl_seconds == 0:
            with self._lock:
                self.misses += 1
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                self.misses += 1
                return None
            expires_at, vec = entry
            if expires_at < now:
                del self._store[key]
                self.misses += 1
                return None
            self._store.move_to_end(key)
            self.hits += 1
            return list(vec)

    def put(self, key: str, vector: Sequence[float]) -> None:
        if self._ttl_seconds == 0:
            return
        expires_at = time.monotonic() + self._ttl_seconds
        with self._lock:
            self._store[key] = (expires_at, list(vector))
            self._store.move_to_end(key)
            while len(self._store) > self._max_entries:
                self._store.popitem(last=False)

    def stats(self) -> dict[str, int]:
        with self._lock:
            return {
                "hits": self.hits,
                "misses": self.misses,
                "entries": len(self._store),
                "max_entries": self._max_entries,
                "ttl_seconds": self._ttl_seconds,
            }


class BGESmallEmbeddingProvider:
    """Verified BAAI/bge-small-en-v1.5 (384-dim, 512-token, MIT) sentence-transformers adapter."""

    provider_name = "sentence_transformers"
    dimensions = BGE_SMALL_DIMENSIONS
    max_seq_tokens = BGE_SMALL_MAX_SEQ_TOKENS
    license_name = BGE_SMALL_LICENSE

    def __init__(
        self,
        *,
        model_id: str = BGE_SMALL_MODEL_ID,
        batch_size: int = 16,
        local_files_only: bool = False,
    ) -> None:
        self.model_id = model_id
        self._batch_size = max(1, batch_size)
        self._local_files_only = local_files_only
        self._model: Any = None
        self._load_lock = threading.Lock()

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model
        with self._load_lock:
            if self._model is not None:
                return self._model
            try:
                from sentence_transformers import SentenceTransformer
            except ImportError as exc:
                raise EmbeddingProviderError(
                    code="EMBEDDING_RUNTIME_MISSING",
                    message=(
                        "sentence-transformers is not installed in this Python environment. "
                        "Install backend dependencies (`pip install -e .`) to run BAAI/bge-small-en-v1.5."
                    ),
                    status_code=503,
                ) from exc

            try:
                model = SentenceTransformer(
                    self.model_id,
                    local_files_only=self._local_files_only,
                )
            except Exception as exc:
                raise EmbeddingProviderError(
                    code="EMBEDDING_MODEL_UNAVAILABLE",
                    message=f"Could not load embedding model '{self.model_id}': {exc}",
                    status_code=503,
                ) from exc

            self._model = model
            return self._model

    def _encode_raw(self, inputs: Sequence[str]) -> list[list[float]]:
        if not inputs:
            return []
        model = self._get_model()
        encoded = model.encode(
            list(inputs),
            batch_size=self._batch_size,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        vectors: list[list[float]] = []
        for row in encoded:
            raw_list = row.tolist() if hasattr(row, "tolist") else [float(v) for v in row]
            if len(raw_list) != self.dimensions:
                raise EmbeddingProviderError(
                    code="EMBEDDING_DIMENSION_MISMATCH",
                    message=(
                        f"Expected {self.dimensions}-dim vectors from '{self.model_id}', "
                        f"received {len(raw_list)}."
                    ),
                    status_code=500,
                )
            vectors.append(l2_normalize(raw_list))
        return vectors

    def embed_passages(self, texts: Sequence[str]) -> list[list[float]]:
        # Passages MUST NOT include the query instruction per BAAI/bge-small-en-v1.5 model card
        cleaned = [" ".join(t.split()).strip() for t in texts]
        return self._encode_raw(cleaned)

    def embed_queries(self, queries: Sequence[str]) -> list[list[float]]:
        formatted = [format_bge_query(q, use_instruction=True) for q in queries]
        return self._encode_raw(formatted)


class CachedEmbeddingService:
    """Caching and in-batch deduplicating facade over any EmbeddingProviderProtocol."""

    def __init__(
        self,
        *,
        provider: EmbeddingProviderProtocol,
        cache: EmbeddingLRUCache | None = None,
    ) -> None:
        self._provider = provider
        self._cache = cache or EmbeddingLRUCache()

    @property
    def provider_name(self) -> str:
        return self._provider.provider_name

    @property
    def model_id(self) -> str:
        return self._provider.model_id

    @property
    def dimensions(self) -> int:
        return self._provider.dimensions

    @property
    def max_seq_tokens(self) -> int:
        return self._provider.max_seq_tokens

    @property
    def license_name(self) -> str:
        return self._provider.license_name

    def model_metadata(self) -> dict[str, Any]:
        return {
            "provider_name": self.provider_name,
            "model_id": self.model_id,
            "dimensions": self.dimensions,
            "max_seq_tokens": self.max_seq_tokens,
            "license": self.license_name,
            "normalization": "L2 unit norm (cosine similarity)",
            "query_instruction": BGE_SMALL_QUERY_INSTRUCTION,
            "pgvector_operator": "cosine_distance (<=>)",
            "pgvector_index": "hnsw (vector_cosine_ops, m=16, ef_construction=64)",
            "runtime_dependencies": ["sentence-transformers>=3.3.0", "torch", "transformers"],
            "cache_stats": self._cache.stats(),
        }

    def embed_passages(self, texts: Sequence[str]) -> EmbeddingBatchResult:
        return self._embed_with_cache(texts=texts, kind="passage")

    def embed_queries(self, queries: Sequence[str]) -> EmbeddingBatchResult:
        return self._embed_with_cache(texts=queries, kind="query")

    def _embed_with_cache(self, *, texts: Sequence[str], kind: str) -> EmbeddingBatchResult:
        if not texts:
            return EmbeddingBatchResult(vectors=[], cache_hits=0, cache_misses=0)

        results: list[list[float] | None] = [None] * len(texts)
        missing_by_key: dict[str, tuple[str, list[int]]] = {}
        hits = 0

        for idx, raw in enumerate(texts):
            normalized = " ".join(raw.split()).strip()
            key = self._cache.make_key(model_id=self.model_id, kind=kind, text=normalized)
            cached = self._cache.get(key)
            if cached is not None:
                results[idx] = cached
                hits += 1
            else:
                if key not in missing_by_key:
                    missing_by_key[key] = (normalized, [])
                missing_by_key[key][1].append(idx)

        misses = len(missing_by_key)
        if missing_by_key:
            keys_order = list(missing_by_key.keys())
            unique_texts = [missing_by_key[k][0] for k in keys_order]
            encoded = (
                self._provider.embed_queries(unique_texts)
                if kind == "query"
                else self._provider.embed_passages(unique_texts)
            )
            if len(encoded) != len(keys_order):
                raise EmbeddingProviderError(
                    code="EMBEDDING_BATCH_MISMATCH",
                    message="Embedding provider returned unexpected vector count.",
                    status_code=500,
                )
            for key, vec in zip(keys_order, encoded, strict=True):
                if len(vec) != self.dimensions:
                    raise EmbeddingProviderError(
                        code="EMBEDDING_DIMENSION_MISMATCH",
                        message=(
                            f"Expected {self.dimensions}-dim vector, received {len(vec)}."
                        ),
                        status_code=500,
                    )
                normed = l2_normalize(vec)
                self._cache.put(key, normed)
                for target_idx in missing_by_key[key][1]:
                    results[target_idx] = list(normed)

        final_vectors = [vec if vec is not None else [0.0] * self.dimensions for vec in results]
        return EmbeddingBatchResult(vectors=final_vectors, cache_hits=hits, cache_misses=misses)


_CACHED_SERVICE_LOCK = threading.Lock()
_CACHED_SERVICE_SINGLETON: CachedEmbeddingService | None = None


def get_embedding_service(settings: Settings) -> CachedEmbeddingService:
    """Return process-wide cached embedding service configured from Settings."""
    global _CACHED_SERVICE_SINGLETON
    if _CACHED_SERVICE_SINGLETON is not None:
        return _CACHED_SERVICE_SINGLETON
    with _CACHED_SERVICE_LOCK:
        if _CACHED_SERVICE_SINGLETON is not None:
            return _CACHED_SERVICE_SINGLETON
        provider = BGESmallEmbeddingProvider(
            model_id=settings.embedding_model_id,
            batch_size=settings.embedding_batch_size,
            local_files_only=settings.embedding_local_files_only,
        )
        cache = EmbeddingLRUCache(
            max_entries=settings.embedding_cache_max_entries,
            ttl_seconds=settings.embedding_cache_ttl_s,
        )
        _CACHED_SERVICE_SINGLETON = CachedEmbeddingService(provider=provider, cache=cache)
        return _CACHED_SERVICE_SINGLETON
