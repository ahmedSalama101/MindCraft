"""Reciprocal rank fusion, at the constant the app already ships.

`lib/retrieval.ts` uses k=60 and so does this, which is the only way the two pipelines can be compared:
a result that ranks differently in the browser and on the server is a bug nobody can see. A list's first
place is worth about as much as its second and third together, so no single signal dominates because its
numbers happen to be larger.
"""
from __future__ import annotations

RRF_K = 60


def fuse(ranked_lists: list[list[str]], k: int = RRF_K) -> list[tuple[str, float]]:
    """Fuse ranked id lists into one order. Ties keep the order they were first seen in."""
    scores: dict[str, float] = {}
    first_seen: dict[str, int] = {}
    seen = 0
    for ranked in ranked_lists:
        for position, item in enumerate(ranked, start=1):
            if item not in scores:
                first_seen[item] = seen
                seen += 1
                scores[item] = 0.0
            scores[item] += 1.0 / (k + position)
    return sorted(scores.items(), key=lambda pair: (-pair[1], first_seen[pair[0]]))
