-- Initialize required PostgreSQL extensions on local pgvector container boot
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;
