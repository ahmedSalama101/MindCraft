"""Chunks: the editor's own idea of a block, ported to the server.

A chunk is a range of a note with the headings above it. That shape is not a preference: a citation has
to name where in the note it came from, and a fixed character window cuts a heading away from the text
under it. So this splits the way `lib/blocks.ts` does on the device - headings, paragraphs, list runs and
fenced code - packs blocks up to a character budget, and never splits a fence.

Pure functions only: no database, no network, no clock.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

MAX_CHARS = 1200
HEADING = re.compile(r"^(#{1,6})[ \t]+(.*)$")
FENCE = re.compile(r"^\s*(```+|~~~+)")


@dataclass(frozen=True)
class Chunk:
    ordinal: int
    text: str
    heading_path: tuple[str, ...]
    char_start: int
    char_end: int


@dataclass(frozen=True)
class _Block:
    text: str
    start: int
    end: int
    heading_path: tuple[str, ...]


def _blocks(body: str) -> list[_Block]:
    """Split a note into blocks, each carrying the heading path in force where it sits."""
    lines = body.splitlines(keepends=True)
    blocks: list[_Block] = []
    path: list[str] = []
    buf: list[str] = []
    buf_start = 0
    offset = 0
    fence: str | None = None

    def flush(end: int) -> None:
        nonlocal buf, buf_start
        text = "".join(buf)
        if text.strip():
            blocks.append(_Block(text=text, start=buf_start, end=end, heading_path=tuple(path)))
        buf = []

    for line in lines:
        start, offset = offset, offset + len(line)
        fence_match = FENCE.match(line)
        if fence is not None:
            buf.append(line)
            if fence_match and fence_match.group(1).startswith(fence[:3]):
                # the closing fence ends the block, and a fence is never split
                flush(offset)
                fence = None
            continue
        if fence_match:
            if not buf:
                buf_start = start
            fence = fence_match.group(1)
            buf.append(line)
            continue
        heading = HEADING.match(line.rstrip("\n"))
        if heading:
            flush(start)
            depth = len(heading.group(1))
            path = path[: depth - 1] + [heading.group(2).strip()]
            blocks.append(_Block(text=line, start=start, end=offset, heading_path=tuple(path)))
            continue
        if not line.strip():
            flush(start)
            continue
        if not buf:
            buf_start = start
        buf.append(line)
    flush(offset)
    return blocks


def _split_long(block: _Block, budget: int) -> list[_Block]:
    """A block longer than the budget is split at line breaks, then at spaces. A fence is never split:
    a code block cut in half is a worse chunk than a long one."""
    if len(block.text) <= budget or FENCE.match(block.text.splitlines()[0] if block.text.splitlines() else ""):
        return [block]
    parts: list[_Block] = []
    cursor = block.start
    for line in re.split(r"(?<=\n)", block.text):
        rest = line
        while len(rest) > budget:
            cut = rest.rfind(" ", 0, budget)
            cut = cut if cut > 0 else budget
            parts.append(_Block(rest[:cut], cursor, cursor + cut, block.heading_path))
            cursor += cut
            rest = rest[cut:]
        piece = rest
        if piece:
            parts.append(_Block(piece, cursor, cursor + len(piece), block.heading_path))
            cursor += len(piece)
    return parts or [block]


def chunks_for(body: str, max_chars: int = MAX_CHARS) -> list[Chunk]:
    """Pack the blocks of a note into chunks, in order, never splitting a fence."""
    out: list[Chunk] = []
    current: list[_Block] = []
    size = 0

    def flush() -> None:
        nonlocal current, size
        if not current:
            return
        text = "".join(b.text for b in current)
        out.append(
            Chunk(
                ordinal=len(out),
                text=text.strip("\n"),
                heading_path=current[0].heading_path,
                char_start=current[0].start,
                char_end=current[-1].end,
            )
        )
        current = []
        size = 0

    for block in _blocks(body):
        for piece in _split_long(block, max_chars):
            if size and size + len(piece.text) > max_chars:
                flush()
            # A block that starts a new heading path begins a new chunk, so a citation never spans two
            # sections: the heading is the thing it has to name.
            if current and piece.heading_path != current[0].heading_path:
                flush()
            current.append(piece)
            size += len(piece.text)
    flush()
    return out
