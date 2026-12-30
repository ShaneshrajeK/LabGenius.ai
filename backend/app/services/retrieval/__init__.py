"""Module 07 semantic retrieval, BGE-small embeddings, and evidence engine package."""

from app.services.retrieval.embeddings import (
    BGESmallEmbeddingProvider,
    CachedEmbeddingService,
    EmbeddingBatchResult,
    EmbeddingLRUCache,
    EmbeddingProviderError,
    EmbeddingProviderProtocol,
    get_embedding_service,
)
from app.services.retrieval.engine import SemanticRetrievalService

__all__ = [
    "BGESmallEmbeddingProvider",
    "CachedEmbeddingService",
    "EmbeddingBatchResult",
    "EmbeddingLRUCache",
    "EmbeddingProviderError",
    "EmbeddingProviderProtocol",
    "SemanticRetrievalService",
    "get_embedding_service",
]
