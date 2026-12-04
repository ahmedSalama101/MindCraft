"""Type sniffing and filename cleaning. Pure functions."""
import io
import zipfile

from api.services.filetypes import clean_filename, is_inline_safe, sniff

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
PDF = b"%PDF-1.7\n" + b"\x00" * 32


def test_known_signatures_are_detected():
    assert sniff(PNG, "photo.png") == "image/png"
    assert sniff(JPEG, "photo.jpg") == "image/jpeg"
    assert sniff(PDF, "doc.pdf") == "application/pdf"


def test_docx_is_detected_inside_a_zip():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("word/document.xml", "<w/>")
    assert sniff(buffer.getvalue(), "letter.docx") == (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )


def test_plain_text_is_accepted_and_binary_is_not():
    assert sniff(b"hello there\n", "notes.md") == "text/markdown"
    assert sniff(b"\x00\x01\x02binary", "notes.md") is None
    assert sniff(b"MZ\x90\x00executable", "setup.exe") is None


def test_a_file_that_lies_about_its_extension_is_rejected():
    assert sniff(b"this is not an image", "photo.png") is None


def test_filenames_lose_paths_and_control_characters():
    assert clean_filename("../../etc/passwd") == "passwd"
    assert clean_filename("C:\\temp\\a\x00b.txt") == "ab.txt"
    assert clean_filename("...") == "file"
    assert len(clean_filename("x" * 500)) == 180


def test_only_safe_types_are_inline():
    assert is_inline_safe("image/png")
    assert not is_inline_safe("text/html")
    assert not is_inline_safe("application/zip")
