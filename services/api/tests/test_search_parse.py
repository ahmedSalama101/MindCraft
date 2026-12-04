"""Search query parsing. Pure functions, no database."""
from api.services.search import parse_query, plain_snippet


def test_plain_text_is_kept_as_the_full_text_query():
    assert parse_query("milk and bread") == {"text": "milk and bread", "tags": [], "paths": []}


def test_tag_operator_is_extracted_and_normalised():
    parsed = parse_query("milk tag:#Errand tag:home")
    assert parsed["text"] == "milk"
    assert parsed["tags"] == ["errand", "home"]


def test_path_operator_supports_quotes_and_nested_folders():
    parsed = parse_query('budget path:"home/admin" path:papers')
    assert parsed["text"] == "budget"
    assert parsed["paths"] == ["home/admin", "papers"]


def test_operators_only_query_has_no_text():
    parsed = parse_query("tag:errand")
    assert parsed["text"] == "" and parsed["tags"] == ["errand"]


def test_query_is_capped():
    assert len(parse_query("x" * 500)["text"]) == 300


def test_snippet_markup_is_stripped():
    assert plain_snippet("buy <b>milk</b> today") == "buy milk today"
    assert plain_snippet(None) == ""
