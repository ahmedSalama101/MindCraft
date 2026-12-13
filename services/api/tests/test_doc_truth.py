"""The documents must describe the repository that exists, and nothing else.

Why this file exists. On 2026-12-11 an architecture audit found four claims in `docs/` that the
code contradicts: a browser database at version 2 that is at 3, a settings record at schema 3
that is at 8, token scopes `notes:read` and `memory:write` that the API has never had, and a
memory schema written as DDL that no migration creates. Every one of them would have been caught
by asking a machine instead of a reader.

So these tests compare the documents to the sources of truth, the same way
`test_schema_drift.py` compares the models to the migrations:

  * every `ADR-NNNN` reference resolves to an ADR file or to a row in `docs/adr/README.md`;
  * every `create table` a document writes exists in a migration, unless the section it sits
    under is marked `[PLANNED]`;
  * every route in `docs/API_REFERENCE.md` outside the planned section is mounted, every mounted
    route is documented, and no planned route is mounted;
  * the IndexedDB version and the settings schema version a document states match the constants.

What these tests deliberately do not do: check columns, check prose, or check that a feature
works. A test that tries to read intent fails on rewording and gets deleted, and then nothing is
checked at all. Each failure message names the file, the claim and the two ways to fix it.

No application import, no database, no network: this runs on any Python 3.10+ interpreter, in the
`api` CI job, on every push.
"""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
DOCS = REPO / "docs"
ADR_DIR = DOCS / "adr"
ADR_INDEX = ADR_DIR / "README.md"
API = REPO / "services" / "api" / "api"
ROUTERS = API / "routers"
MIGRATIONS = REPO / "services" / "api" / "migrations" / "versions"

# Files whose prose can make a claim about the repository. Markdown outside docs/ counts, and so
# does the code that names an ADR in a comment, because a reader follows either one.
SOURCE_GLOBS = (
    "docs/**/*.md",
    "lib/**/*.ts",
    "components/**/*.tsx",
    "e2e/**/*.ts",
    "services/api/**/*.py",
    "scripts/**/*.mjs",
)
SOURCE_FILES = ("README.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "NOTICE")

ADR_REF = re.compile(r"\bADR-(\d{4})\b")
ADR_FILE = re.compile(r"^(\d{4})-[a-z0-9][a-z0-9-]*\.md$")
ADR_INDEX_ROW = re.compile(r"^\|\s*(\d{4})\s*\|", re.MULTILINE)
CREATE_TABLE = re.compile(r"create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)", re.IGNORECASE)
HEADING = re.compile(r"^(#{1,4})\s+(.*)$")
PLANNED = re.compile(r"\[PLANNED\]", re.IGNORECASE)

ROUTE_DECORATOR = re.compile(
    r"@(router|root_router)\.(get|post|put|patch|delete)\(\s*[\"']([^\"']*)[\"']", re.IGNORECASE
)
ROUTER_PREFIX = re.compile(r"APIRouter\([^)]*?prefix=[\"']([^\"']*)[\"']", re.IGNORECASE)
INCLUDE_ROUTER = re.compile(
    r"app\.include_router\((\w+)\.(\w+)(?:\s*,\s*prefix=([A-Za-z_]+|\"[^\"]*\"))?", re.IGNORECASE
)
API_PREFIX_CONST = re.compile(r"^API_PREFIX\s*=\s*[\"']([^\"']+)[\"']", re.MULTILINE)

# Routes FastAPI serves itself. They are documented because a person needs them, and they are not
# decorators, so they are named here rather than parsed.
FRAMEWORK_ROUTES = {("GET", "/openapi.json"), ("GET", "/docs"), ("GET", "/redoc")}

# A documented path uses readable parameter names (`{wid}`, `{id}`); the code uses the model's
# (`{workspace_id}`, `{note_id}`). The names carry no meaning across the wire, so they compare as one.
PARAM = re.compile(r"\{[^}]*\}")


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _source_files() -> list[Path]:
    files = [REPO / name for name in SOURCE_FILES if (REPO / name).exists()]
    for pattern in SOURCE_GLOBS:
        files.extend(sorted(REPO.glob(pattern)))
    return files


def _adr_numbers_with_files() -> set[str]:
    return {match.group(1) for path in ADR_DIR.glob("*.md") if (match := ADR_FILE.match(path.name))}


def _adr_numbers_in_index() -> set[str]:
    if not ADR_INDEX.exists():
        return set()
    return set(ADR_INDEX_ROW.findall(_read(ADR_INDEX)))


def _normalise_path(path: str) -> str:
    return PARAM.sub("{}", path).rstrip("/") or "/"


def _mounted_routes() -> set[tuple[str, str]]:
    """Every route the application mounts, read from the decorators and the include_router calls."""
    main = _read(API / "main.py")
    api_prefix = API_PREFIX_CONST.search(main)
    prefix_value = api_prefix.group(1) if api_prefix else "/api/v1"

    mounts: dict[tuple[str, str], str] = {}
    for match in INCLUDE_ROUTER.finditer(main):
        module, attribute, raw_prefix = match.groups()
        if raw_prefix is None:
            mount = ""
        elif raw_prefix == "API_PREFIX":
            mount = prefix_value
        else:
            mount = raw_prefix.strip("\"'")
        mounts[(module, attribute)] = mount

    routes: set[tuple[str, str]] = set()
    for path in sorted(ROUTERS.glob("*.py")):
        module = path.stem
        text = _read(path)
        own = ROUTER_PREFIX.search(text)
        router_prefix = own.group(1) if own else ""
        for match in ROUTE_DECORATOR.finditer(text):
            attribute, method, route = match.groups()
            # The mount belongs to the attribute the decorator names, not to the module: `health`
            # mounts `router` under the API prefix and `root_router` at the root.
            mount = mounts.get((module, attribute))
            if mount is None:
                continue
            routes.add((method.upper(), _normalise_path(f"{mount}{router_prefix}{route}")))
    return routes


def _base_path() -> str:
    """The prefix the contract states, which its tables leave off their paths."""
    match = re.search(r"Base path `([^`]+)`", _read(DOCS / "API_REFERENCE.md"))
    return match.group(1).rstrip("/") if match else "/api/v1"


def _forms(route: tuple[str, str]) -> set[tuple[str, str]]:
    """A documented path may be written with or without the base path; both mean the same route."""
    method, path = route
    if (method, path) in FRAMEWORK_ROUTES:
        return {(method, path)}
    base = _base_path()
    return {(method, path), (method, f"{base}{path}")}


def _documented_routes() -> tuple[set[tuple[str, str]], set[tuple[str, str]]]:
    """(live, planned) routes from API_REFERENCE.md, split by the 'Planned surface' heading."""
    text = _read(DOCS / "API_REFERENCE.md")
    live: set[tuple[str, str]] = set()
    planned: set[tuple[str, str]] = set()
    in_planned = False
    for line in text.splitlines():
        heading = HEADING.match(line)
        if heading:
            if heading.group(2).strip().lower().startswith("planned surface"):
                in_planned = True
            elif len(heading.group(1)) <= 2:
                in_planned = False
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")] if line.startswith("|") else []
        if len(cells) < 2:
            continue
        method, raw_path = cells[0].upper(), cells[1].strip("`")
        if method not in {"GET", "POST", "PUT", "PATCH", "DELETE"} or not raw_path.startswith("/"):
            continue
        entry = (method, _normalise_path(raw_path))
        (planned if in_planned else live).add(entry)
    return live, planned


def _tables_in_migrations() -> set[str]:
    tables: set[str] = set()
    for path in sorted(MIGRATIONS.glob("*.py")):
        tables.update(name.lower() for name in CREATE_TABLE.findall(_read(path)))
    return tables


def _tables_in_document(path: Path) -> list[tuple[str, bool, int]]:
    """(table, under a [PLANNED] heading, line number) for each create table inside a fenced block."""
    found: list[tuple[str, bool, int]] = []
    planned_heading = False
    in_fence = False
    for number, line in enumerate(_read(path).splitlines(), start=1):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            for name in CREATE_TABLE.findall(line):
                found.append((name.lower(), planned_heading, number))
        else:
            heading = HEADING.match(line)
            if heading:
                planned_heading = bool(PLANNED.search(heading.group(2)))
    return found


# --- the guards ---------------------------------------------------------------


def test_the_documents_are_read_at_all() -> None:
    """A renamed folder or a regex that stopped matching must fail loudly, not pass on nothing."""
    files = _source_files()
    assert len(files) > 40, f"only {len(files)} source files found; the globs are wrong"
    references = {number for path in files for number in ADR_REF.findall(_read(path))}
    assert len(references) > 5, f"only {len(references)} ADR references found; the pattern is wrong"
    live, planned = _documented_routes()
    assert len(live) > 20, f"only {len(live)} documented routes found; the table parser is wrong"
    assert planned, "no planned routes found; the 'Planned surface' split stopped working"
    assert len(_mounted_routes()) > 20, "too few mounted routes found; the decorator parser is wrong"
    assert len(_tables_in_migrations()) > 5, "too few migrated tables found"
    assert len(_tables_in_document(DOCS / "DATABASE_SCHEMA.md")) > 5, "too few documented tables found"


# --- ADRs ---------------------------------------------------------------------


def test_no_two_adr_files_share_a_number() -> None:
    """Two records under one number make every reference to that number ambiguous.

    A `-plan.md` file is a companion to its ADR rather than a second record (0024 has one), so it is
    not counted. Everything else is: on 2026-12-11 two different decisions were both written as
    ADR-0030 within an hour of each other, and nothing noticed until this test existed.
    """
    numbers = [
        match.group(1)
        for path in ADR_DIR.glob("*.md")
        if (match := ADR_FILE.match(path.name)) and not path.name.endswith("-plan.md")
    ]
    duplicates = sorted({number for number in numbers if numbers.count(number) > 1})
    assert not duplicates, (
        f"two ADR files share a number: {duplicates}. Renumber the newer record and add it to "
        "docs/adr/README.md; a reference to that number is ambiguous until one of them moves."
    )


def test_the_adr_index_lists_every_adr_file() -> None:
    """The index is the map. A file it does not list is an ADR nobody will find."""
    unlisted = _adr_numbers_with_files() - _adr_numbers_in_index()
    assert not unlisted, (
        f"ADR files missing from docs/adr/README.md: {sorted(unlisted)}. "
        "Add a row for each, or delete the file."
    )


def test_every_adr_reference_resolves() -> None:
    """A reference to an ADR that does not exist sends a reader to a dead end."""
    known = _adr_numbers_with_files() | _adr_numbers_in_index()
    missing: dict[str, list[str]] = {}
    for path in _source_files():
        for number in ADR_REF.findall(_read(path)):
            if number not in known:
                missing.setdefault(number, []).append(str(path.relative_to(REPO)))
    assert not missing, (
        "ADR references that resolve to nothing: "
        + "; ".join(f"ADR-{number} in {', '.join(sorted(set(files))[:3])}" for number, files in sorted(missing.items()))
        + ". Write the ADR, or list the number in docs/adr/README.md as reserved."
    )


# --- tables -------------------------------------------------------------------


def test_every_documented_table_is_migrated_or_marked_planned() -> None:
    """DDL in a document reads as shipped schema. Only a [PLANNED] heading makes it a proposal."""
    migrated = _tables_in_migrations()
    offenders = [
        (name, line)
        for name, planned, line in _tables_in_document(DOCS / "DATABASE_SCHEMA.md")
        if not planned and name not in migrated
    ]
    assert not offenders, (
        "docs/DATABASE_SCHEMA.md writes tables that no migration creates: "
        + ", ".join(f"{name} (line {line})" for name, line in offenders)
        + ". Either write the migration, or move the block under a heading marked [PLANNED]."
    )


def test_every_migrated_table_is_documented() -> None:
    """The other direction: a table nobody wrote down is a table nobody can reason about."""
    documented = {name for name, _, _ in _tables_in_document(DOCS / "DATABASE_SCHEMA.md")}
    undocumented = sorted(_tables_in_migrations() - documented)
    assert not undocumented, (
        f"tables created by a migration but absent from docs/DATABASE_SCHEMA.md: {undocumented}"
    )


# --- routes -------------------------------------------------------------------


def test_every_documented_route_is_mounted() -> None:
    """A route in the contract that the application does not serve is a lie to a client author."""
    live, _ = _documented_routes()
    mounted = _mounted_routes() | FRAMEWORK_ROUTES
    missing = sorted(route for route in live if not (_forms(route) & mounted))
    assert not missing, (
        "docs/API_REFERENCE.md documents routes that are not mounted: "
        + ", ".join(f"{method} {path}" for method, path in missing)
        + ". Mount it, or move the row under 'Planned surface'."
    )


def test_every_mounted_route_is_documented() -> None:
    """A mounted route nobody documented is a surface a person can only find by reading the code."""
    live, _ = _documented_routes()
    documented = {form for route in live for form in _forms(route)}
    undocumented = sorted(route for route in _mounted_routes() if route not in documented)
    assert not undocumented, (
        "routes mounted but not in docs/API_REFERENCE.md: "
        + ", ".join(f"{method} {path}" for method, path in undocumented)
        + ". Document the route in the same change that mounts it."
    )


def test_no_planned_route_is_mounted() -> None:
    """The planned section is a promise, not a description. A route that appears in both is drift."""
    _, planned = _documented_routes()
    mounted = _mounted_routes()
    landed = sorted(route for route in planned if _forms(route) & mounted)
    assert not landed, (
        "routes under 'Planned surface' that are actually mounted: "
        + ", ".join(f"{method} {path}" for method, path in landed)
        + ". Move the row out of the planned section."
    )


# --- versions -----------------------------------------------------------------


def test_the_stated_browser_versions_match_the_code() -> None:
    """Two numbers that were both wrong by the audit, and both cheap to keep right."""
    store = _read(REPO / "lib" / "store.ts")
    settings = _read(REPO / "lib" / "settings.ts")
    db_version = re.search(r"DB_VERSION\s*=\s*(\d+)", store)
    schema_version = re.search(r"SETTINGS_SCHEMA_VERSION\s*=\s*(\d+)", settings)
    assert db_version, "lib/store.ts no longer declares DB_VERSION"
    assert schema_version, "lib/settings.ts no longer declares SETTINGS_SCHEMA_VERSION"

    doc = _read(DOCS / "DATABASE_SCHEMA.md")
    stated_db = re.search(r"The database is at version (\d+)", doc)
    stated_schema = re.search(r"schemaVersion: (\d+)", doc)
    assert stated_db, (
        "docs/DATABASE_SCHEMA.md no longer states the browser database version in the sentence "
        "'The database is at version N'. Restore the sentence or update this test."
    )
    assert stated_schema, (
        "docs/DATABASE_SCHEMA.md no longer states the settings schemaVersion. Restore it or update this test."
    )
    assert stated_db.group(1) == db_version.group(1), (
        f"docs/DATABASE_SCHEMA.md says the database is at version {stated_db.group(1)}, "
        f"lib/store.ts says {db_version.group(1)}"
    )
    assert stated_schema.group(1) == schema_version.group(1), (
        f"docs/DATABASE_SCHEMA.md says schemaVersion {stated_schema.group(1)}, "
        f"lib/settings.ts says {schema_version.group(1)}"
    )


# ----------------------------------------------------------------------------------------------------------
# The API's own README. It claimed, months after the fact, that auth, workspaces, notes, tags, links, search,
# attachments and import/export were "not implemented yet" while `api/main.py` mounted all of them. The list
# under that heading is the one a developer reads first, so it is checked like any other claim.

API_README = REPO / "services" / "api" / "README.md"
NOT_IMPLEMENTED = re.compile(r"^##\s+What is not implemented yet\s*$(.*?)(?=^##\s|\Z)", re.MULTILINE | re.DOTALL)


def mounted_routers() -> set[str]:
    main = (API / "main.py").read_text(encoding="utf-8")
    return {name for name, _ in re.findall(r"app\.include_router\((\w+)\.(\w+)", main)}


def test_api_readme_does_not_call_a_mounted_router_unimplemented() -> None:
    """Every router the service mounts is absent from the README's 'not implemented' section."""
    text = API_README.read_text(encoding="utf-8")
    section = NOT_IMPLEMENTED.search(text)
    assert section, "services/api/README.md lost its 'What is not implemented yet' section"
    # A claim is a name in a list - "auth, workspaces, notes, tags" - not a word in a sentence about notes in
    # the browser. So a router counts as claimed-unimplemented when it starts a list item or follows a comma,
    # a semicolon, a colon or "and", which is how the stale sentence was written.
    body = section.group(1)
    wrongly = sorted(
        r for r in mounted_routers()
        if re.search(rf"(?:^|[,;:]|\band\b)[ \t]*{re.escape(r)}\b", body, re.IGNORECASE | re.MULTILINE)
    )
    assert not wrongly, (
        "services/api/README.md says these are not implemented, and api/main.py mounts them: "
        f"{', '.join(wrongly)}. Either the README is out of date - move them to 'What is implemented today' - "
        "or the router should not be mounted."
    )
