"""Search query parsing and the SQL that answers it.

Operators: `tag:errand` (repeatable) and `path:home` or `path:"home/admin"`. Everything else is
full-text, run against the same expression migration 0001 indexed, so the GIN index is used.
"""
from __future__ import annotations

import re
import shlex

MAX_QUERY_LENGTH = 300

OPERATOR_RE = re.compile(r"(?P<key>tag|path):(?P<value>\"[^\"]+\"|\S+)")


def parse_query(raw: str) -> dict:
    """Splits a search string into the full-text part and the operator filters."""
    if raw is None:
        raw = ""
    if len(raw) > MAX_QUERY_LENGTH:
        raw = raw[:MAX_QUERY_LENGTH]
    tags: list[str] = []
    paths: list[str] = []
    text_parts: list[str] = []
    position = 0
    for match in OPERATOR_RE.finditer(raw):
        text_parts.append(raw[position : match.start()])
        position = match.end()
        value = match.group("value").strip('"').strip()
        if not value:
            continue
        if match.group("key") == "tag":
            name = value.lstrip("#").lower()
            if name and name not in tags:
                tags.append(name)
        else:
            path = " ".join(value.split())
            if path and path not in paths:
                paths.append(path)
    text_parts.append(raw[position:])
    text = " ".join(" ".join(text_parts).split())
    return {"text": text, "tags": tags, "paths": paths}


def snippet_options() -> str:
    return "StartSel=<b>, StopSel=</b>, MaxFragments=2, MaxWords=35, MinWords=8, FragmentDelimiter= … "


def plain_snippet(headline: str | None) -> str:
    """ts_headline returns <b> around matches; the API hands back plain text."""
    if not headline:
        return ""
    return headline.replace("<b>", "").replace("</b>", "")


def quote_terms(text: str) -> str:
    """websearch_to_tsquery handles quotes itself; this only guards shlex on odd input."""
    try:
        shlex.split(text)
    except ValueError:
        return text.replace('"', " ")
    return text
