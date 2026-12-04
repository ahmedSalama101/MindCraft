"""Tag and wiki-link parsing. Pure functions, no database."""
from api.services.markup import clean_explicit_tags, extract_links, extract_tags


def test_tags_are_found_deduplicated_and_lowercased():
    assert extract_tags("Buy milk #Errand and bread #errand #home") == ["errand", "home"]


def test_tags_ignore_hashes_inside_words_urls_and_colours():
    body = "issue #12 see http://x.test/#anchor #home and #" + "a" * 70
    assert extract_tags(body) == ["12", "home"]


def test_tags_support_arabic_letters():
    assert extract_tags("قائمة #مشتريات و #عمل") == ["مشتريات", "عمل"]


def test_tag_count_is_capped():
    body = " ".join(f"#t{i}" for i in range(200))
    assert len(extract_tags(body)) == 100


def test_links_are_found_deduplicated_and_trimmed():
    body = "See [[Weekly review]] and [[  Weekly   review ]] and [[Groceries]]"
    assert extract_links(body) == ["Weekly review", "Groceries"]


def test_links_ignore_empty_and_nested_brackets():
    assert extract_links("[[ ]] [[[nested]]] [[ok]]") == ["nested", "ok"]


def test_explicit_tags_are_normalised():
    assert clean_explicit_tags(["#Home", " home ", "", "Errand"]) == ["home", "errand"]
    assert clean_explicit_tags(None) == []
