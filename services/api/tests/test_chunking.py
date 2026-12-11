"""Chunks follow the editor's blocks, not a character window."""
from __future__ import annotations

from api.services.chunking import MAX_CHARS, chunks_for


def test_a_note_becomes_one_chunk_with_no_heading():
    chunks = chunks_for("Just a paragraph.\n\nAnd a second one.\n")
    assert len(chunks) == 1
    assert chunks[0].heading_path == ()
    assert chunks[0].ordinal == 0
    assert "second" in chunks[0].text


def test_a_heading_sets_the_path_and_starts_a_chunk():
    body = "# Title\n\nintro\n\n## Part\n\nunder part\n"
    chunks = chunks_for(body)
    paths = [c.heading_path for c in chunks]
    assert ("Title",) in paths
    assert ("Title", "Part") in paths
    part = next(c for c in chunks if c.heading_path == ("Title", "Part"))
    assert "under part" in part.text


def test_a_fence_is_never_split_even_when_it_is_long():
    code = "```python\n" + "\n".join(f"x{i} = {i}" for i in range(200)) + "\n```\n"
    chunks = chunks_for("intro\n\n" + code, max_chars=200)
    fenced = [c for c in chunks if "```" in c.text]
    assert len(fenced) == 1, "the fence came out in pieces"
    assert fenced[0].text.count("```") == 2
    assert "x199" in fenced[0].text


def test_a_long_paragraph_is_split_at_spaces():
    body = " ".join(["word"] * 500) + "\n"
    chunks = chunks_for(body, max_chars=200)
    assert len(chunks) > 1
    assert all(len(c.text) <= 200 for c in chunks)
    assert all("  " not in c.text for c in chunks)


def test_the_default_budget_is_the_answer_budget():
    assert MAX_CHARS == 1200


def test_offsets_point_at_the_note():
    body = "# A\n\nalpha\n\n# B\n\nbeta\n"
    for chunk in chunks_for(body):
        assert body[chunk.char_start : chunk.char_end].strip() != ""
        assert chunk.char_start < chunk.char_end


def test_an_empty_note_has_no_chunks():
    assert chunks_for("") == []
    assert chunks_for("\n\n   \n") == []
