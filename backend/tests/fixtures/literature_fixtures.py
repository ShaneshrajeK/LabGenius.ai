"""Controlled OpenAlex and Crossref API response fixtures for deterministic tests."""

from __future__ import annotations

from typing import Any

OPENALEX_SEARCH_FIXTURE: dict[str, Any] = {
    "meta": {"count": 42, "db_response_time_ms": 18, "page": 1, "per_page": 10},
    "results": [
        {
            "id": "https://openalex.org/W2741809807",
            "doi": "https://doi.org/10.1021/JACS.0C12345",
            "title": "Palladium-Catalyzed Cross-Coupling in Aqueous Micellar Media",
            "publication_year": 2023,
            "publication_date": "2023-06-14",
            "ids": {
                "openalex": "https://openalex.org/W2741809807",
                "doi": "https://doi.org/10.1021/jacs.0c12345",
                "pmid": "https://pubmed.ncbi.nlm.nih.gov/37310001",
            },
            "authorships": [
                {
                    "author": {
                        "display_name": "Elena Rostova",
                        "orcid": "https://orcid.org/0000-0002-1825-0097",
                    },
                    "institutions": [{"display_name": "ETH Zurich"}],
                },
                {
                    "author": {"display_name": "Kenji Takahashi", "orcid": None},
                    "institutions": [{"display_name": "Kyoto University"}],
                },
            ],
            "abstract_inverted_index": {
                "A": [0],
                "mild": [1],
                "Suzuki-Miyaura": [2],
                "protocol": [3],
                "using": [4],
                "Pd(OAc)2": [5],
                "is": [6],
                "reported.": [7],
            },
            "primary_location": {
                "landing_page_url": "https://pubs.acs.org/doi/10.1021/jacs.0c12345",
                "license": "acs-authorchoice-oa",
                "license_id": None,
                "source": {"display_name": "Journal of the American Chemical Society"},
            },
            "open_access": {
                "is_oa": True,
                "oa_status": "bronze",
                "oa_url": "https://pubs.acs.org/doi/10.1021/jacs.0c12345",
            },
            "cited_by_count": 19,
        },
        {
            "id": "https://openalex.org/W2999999999",
            "doi": "https://doi.org/10.1038/s41557-024-01400-1",
            "title": "Photoredox Nickel Dual Catalysis Under Flow Conditions",
            "publication_year": 2024,
            "publication_date": "2024-02-01",
            "authorships": [
                {
                    "author": {"display_name": "Samira Patel", "orcid": None},
                    "institutions": [],
                }
            ],
            "abstract_inverted_index": None,
            "primary_location": {
                "landing_page_url": "https://www.nature.com/articles/s41557-024-01400-1",
                "license": "cc-by",
                "license_id": "https://creativecommons.org/licenses/by/4.0/",
                "source": {"display_name": "Nature Chemistry"},
            },
            "open_access": {
                "is_oa": True,
                "oa_status": "hybrid",
                "oa_url": "https://www.nature.com/articles/s41557-024-01400-1.pdf",
            },
            "cited_by_count": 8,
        },
    ],
}

CROSSREF_SEARCH_FIXTURE: dict[str, Any] = {
    "status": "ok",
    "message-type": "work-list",
    "message": {
        "total-results": 25,
        "items": [
            {
                "DOI": "10.1021/jacs.0c12345",
                "URL": "https://doi.org/10.1021/jacs.0c12345",
                "title": ["Palladium-Catalyzed Cross-Coupling in Aqueous Micellar Media"],
                "container-title": ["Journal of the American Chemical Society"],
                "published": {"date-parts": [[2023, 6, 14]]},
                "author": [
                    {
                        "given": "Elena",
                        "family": "Rostova",
                        "ORCID": "https://orcid.org/0000-0002-1825-0097",
                        "affiliation": [{"name": "ETH Zurich"}],
                    }
                ],
                "abstract": "<jats:p>Detailed <jats:italic>mechanistic</jats:italic> calorimetry &amp; kinetics.</jats:p>",
                "ISSN": ["0002-7863"],
                "is-referenced-by-count": 20,
            },
            {
                "DOI": "10.1002/anie.202209876",
                "URL": "https://doi.org/10.1002/anie.202209876",
                "title": ["Copper-Free Sonogashira Coupling in Bio-Derived Solvents"],
                "container-title": ["Angewandte Chemie International Edition"],
                "published-online": {"date-parts": [[2022, 11, 3]]},
                "author": [{"given": "Lucas", "family": "Meyer", "affiliation": []}],
                "license": [
                    {
                        "URL": "https://creativecommons.org/licenses/by/4.0/",
                        "content-version": "vor",
                    }
                ],
                "link": [
                    {
                        "URL": "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1002/anie.202209876",
                        "content-type": "application/pdf",
                    }
                ],
                "is-referenced-by-count": 11,
            },
        ],
    },
}
