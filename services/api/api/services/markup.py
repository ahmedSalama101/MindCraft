"""Tag and wiki-link parsing. Pure functions so they are unit tested without a database.

Tags: `#word` at a word boundary, letters, digits, `_`, `-` and Arabic letters, 1-64 characters.
Wiki links: `[[Title]]`, the first 500 characters of the target kept, duplicates collapsed.
"""
from __future__ import annotations

import re

TAG_RE = re.compile(r"(?<![\w/#])#([\w\-\u0600-\u06FF]{1,64})(?![\w\-])", re.UNICODE)
WIKI_RE = re.compile(r"\[\[([^\[\]\n]{1,500})\]\]")

MAX_TAGS_PER_NOTE = 100
MAX_LINKS_PER_NOTE = 500


def extract_tags(body: str) -> list[str]:
    """Unique tag names in the order they first appear, lowercased for stable matching."""
    seen: dict[str, None] = {}
    for match in TAG_RE.finditer(body or ""):
        name = match.group(1).strip().lower()
        if name and name not in seen:
            seen[name] = None
        if len(seen) >= MAX_TAGS_PER_NOTE:
            break
    return list(seen)


def extract_links(body: str) -> list[str]:
    """Unique link targets in the order they first appear, whitespace collapsed."""
    seen: dict[str, None] = {}
    for match in WIKI_RE.finditer(body or ""):
        title = " ".join(match.group(1).split())
        if title and title not in seen:
            seen[title] = None
        if len(seen) >= MAX_LINKS_PER_NOTE:
            break
    return list(seen)


def clean_explicit_tags(tags: list[str] | None) -> list[str]:
    """Explicit tags are normalised the same way as derived ones: lowercased, no leading #."""
    if not tags:
        return []
    seen: dict[str, None] = {}
    for raw in tags:
        name = raw.strip().lstrip("#").strip().lower()
        if name:
            seen[name] = None
        if len(seen) >= MAX_TAGS_PER_NOTE:
            break
    return list(seen)
