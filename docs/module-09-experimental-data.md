# Module 09 — Experimental Data Management, Versioning & Provenance

## Overview

Module 09 implements scientific dataset ingestion, validation, reproducible cleaning, manual experiment tracking, and strict 5-way provenance isolation under `/api/v1/projects/{project_id}/datasets/*` and `/experiments/*`.

## Architecture & Guarantees

### 1. Input Methods
- **CSV Upload (`POST /datasets/upload`)**: Accepts UTF-8 `.csv` files, checks size/column/row bounds, flags spreadsheet formula-injection risks for safe CSV export, stores raw file bytes immutably in private Supabase Storage (`x-upsert: false`) using the caller's Bearer JWT, and captures `v1-original`.
- **Manual Experiment Entry (`POST /experiments`)**: Creates an experiment record bound to a project schema snapshot and explicit provenance category.
- **Structured Result Entry (`POST /experiments/{experiment_id}/results`)**: Validates measurements against the project's configurable `experiment_schema`, normalizes compatible physical units, detects missing fields, checks invalid categorical combinations, and computes provenance-isolated outlier flags without silently discarding rows.

### 2. Configurable Validation & Unit Normalization
- Column mapping supports automatic synonym suggestion (`suggest_column_mapping`) and explicit user overrides.
- Unit normalization converts compatible physical units across temperature (`K`, `°F` -> `°C`), time (`ms`, `min`, `h`, `d` -> `s`), mass (`µg`, `mg`, `kg` -> `g`), volume (`µL`, `L` -> `mL`), molar concentration (`mM`, `µM` -> `M`), pressure (`mbar`, `atm`, `kPa`, `psi`, `torr` -> `bar`), and yield/efficiency (`fraction` -> `%`), rejecting incompatible families (`INCOMPATIBLE_UNIT`).
- Validation checks missing values, data types, numerical bounds, allowed categorical sets, user-defined invalid categorical combinations (e.g., `Water` + `NaH`), exact duplicates, condition duplicates, and Tukey IQR / Modified Z-score outliers.
- **No silent deletion**: Outliers and rows with missing values are flagged and retained in `v1-original`.

### 3. Strict 5-Way Provenance Separation
Datasets, versions, experiments, and results enforce separation across:
1. `published_experimental`
2. `user_entered`
3. `simulated`
4. `ai_interpreted`
5. `model_predicted`

Mixed provenance rows or conflicting experiment/result categories raise `PROVENANCE_MIXING_FORBIDDEN` unless explicitly overridden during audit-logged inspection.

### 4. Immutable Versioning & Reproducibility
- `v1-original` is marked `is_immutable = true`; attempts to overwrite or reuse an existing tag return HTTP `409 Conflict` (`DATASET_VERSION_IMMUTABLE`).
- Processed versions (`v2-processed`, `v3-processed`, ...) store `parent_version_id`, `processing_config`, `processing_config_sha256`, `transformation_history`, and deterministic output `sha256`.
- `GET /datasets/{dataset_id}/reproduce/{version_id}` re-executes `processing_config` from the parent snapshot and asserts byte-identical SHA-256 checksums.
