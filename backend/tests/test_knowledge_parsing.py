"""Generated layout probes only. These records are never evidence or evaluation data."""

import io
import json
import subprocess
import zipfile
from base64 import b64encode

import pytest
from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE
from PIL import Image

from app.knowledge import parsing
from app.knowledge.parsing import parse


def _image(format="PNG"):
    buffer = io.BytesIO()
    Image.new("RGB", (40, 30), "blue").save(buffer, format, comment=b"private")
    return buffer.getvalue()


def _document(doc):
    buffer = io.BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


def _pdf(*pages: str, catalog: str = "") -> bytes:
    """Simple test pages using PDF point coordinates, text and ruled cells."""
    refs = " ".join(f"{4 + 2 * i} 0 R" for i in range(len(pages)))
    objects = [
        f"<< /Type /Catalog /Pages 2 0 R {catalog} >>",
        f"<< /Type /Pages /Count {len(pages)} /Kids [{refs}] >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for stream in pages:
        objects.extend(
            [
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
                f"/Resources << /Font << /F1 3 0 R >> >> /Contents {len(objects) + 2} 0 R >>",
                f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
            ]
        )
    pdf = "%PDF-1.4\n"
    offsets = []
    for number, obj in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf += f"{number} 0 obj\n{obj}\nendobj\n"
    start = len(pdf)
    pdf += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n"
    pdf += "".join(f"{offset:010d} 00000 n \n" for offset in offsets)
    pdf += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n"
    return pdf.encode()


def test_markdown_preserves_context_order_and_overlap():
    body = (
        "# Parent\nWarning: TEST CONTEXT\n## Child\n"
        "1. alpha\n2. beta\n3. gamma\n4. delta\n\n"
        "# Elsewhere\nதமிழ் සිංහල"
    )
    blocks = parse("a.markdown", body.encode(), chunk_tokens=8, overlap=4)
    first, second, third = [b for b in blocks if b.kind == "procedure"]
    assert first.section == "Parent > Child"
    assert first.text == "1. alpha\n\n2. beta"
    assert second.text == "2. beta\n\n3. gamma"
    assert third.text.endswith("4. delta")
    assert all(b.warnings == "Warning: TEST CONTEXT" for b in blocks[:-1])
    assert blocks[-1].warnings is None and blocks[-1].text == "தமிழ் සිංහල"
    assert all(b.page_start is b.page_end is None for b in blocks)


def test_table_keeps_rows_and_repeats_headers():
    body = b"Title\n=====\n|A|B|\n|---|---|\n|one|two|\n|three|four|\n"
    blocks = parse("a.md", body, chunk_tokens=6, overlap=0)
    assert [b.text for b in blocks] == ["A | B\none | two", "A | B\nthree | four"]
    assert all(b.kind == "table" and b.section == "Title" for b in blocks)


def test_long_sentence_overlap_stays_within_section():
    body = b"# A\nA B C D E F G H\n# B\nJ K"
    blocks = parse("a.md", body, chunk_tokens=4, overlap=1)
    assert [b.text for b in blocks] == ["A B C D", "D E F G", "G H", "J K"]


def test_warning_section_carries_into_next_procedure():
    data = b"# Parent\n## Caution\nTEST ONLY\n## Steps\n1. A\n2. B\n# New\nSample"
    blocks = parse("a.md", data)
    assert blocks[1].warnings == "Caution\nTEST ONLY"
    assert blocks[1].kind == "procedure"
    assert blocks[2].warnings is None


def test_review_limits_are_atomic():
    with pytest.raises(ValueError, match="^chunk_limit$"):
        parse("a.csv", b"code,description\n" + b"A,b\n" * 257)
    with pytest.raises(ValueError, match="^invalid_chunk_config$"):
        parse("a.md", b"A", chunk_tokens=10, overlap=10)


def test_records_preserve_code_and_causes():
    rows = b'\xef\xbb\xbfcode,description,causes\r\nA.1+2,"a, b","c\nd"\r\n'
    (block,) = parse("a.csv", rows)
    assert block.code == "A.1+2"
    assert "a, b" in block.text and "c\nd" in block.text
    data = {"errors": [{"code": "A.1+2", "description": "a, b", "causes": ["c", "d"]}]}
    assert parse("a.json", json.dumps(data).encode()) == [block]


def test_json_sections():
    data = {
        "sections": [
            {"section": "Parent", "warning": "source context"},
            {
                "section": "Child",
                "level": 2,
                "steps": ["one", "two"],
                "table": [["A", "B"], ["X", "Y"]],
            },
        ]
    }
    warning, procedure, table = parse("a.json", json.dumps(data).encode())
    assert warning.kind == "warning"
    assert procedure.text == "one\n\ntwo"
    assert table.section == "Parent > Child" and table.warnings == "source context"


def test_markdown_uses_only_sanitized_pixels():
    data = b64encode(_image("JPEG"))
    (block,) = parse("a.md", b"![Figure 1](data:image/jpeg;base64," + data + b")")
    (figure,) = block.figures
    assert figure.caption == "Figure 1" and figure.page is None
    assert figure.png.startswith(b"\x89PNG") and b"private" not in figure.png
    with Image.open(io.BytesIO(figure.png)) as image:
        assert image.size == (40, 30)
        assert not image.info


def test_docx_body_order_and_caption():
    doc = Document()
    doc.add_heading("Heading", 1)
    doc.add_paragraph("Intro")
    table = doc.add_table(rows=2, cols=2)
    for cell, text in zip(table._cells, ["A", "B", "C", "D"], strict=True):
        cell.text = text
    doc.add_paragraph("List item", style="List Number")
    image = doc.add_picture(io.BytesIO(_image()))
    image._inline.docPr.set("descr", "Figure 1")
    blocks = parse("a.docx", _document(doc))
    assert [b.kind for b in blocks] == ["text", "table", "procedure", "diagram"]
    assert all(b.page_start is None and b.section == "Heading" for b in blocks)
    assert blocks[1].text == "A | B\nC | D"
    assert blocks[-1].figures[0].caption == "Figure 1"


def test_uncaptioned_image_carries_source_label():
    body = b"Source label\n\n![](data:image/png;base64," + b64encode(_image()) + b")"
    (block,) = parse("a.md", body)
    assert block.kind == "diagram"
    assert block.figures[0].caption == block.text == "Source label"


def test_fixed_failure_when_ocr_times_out(monkeypatch):
    monkeypatch.setattr(parsing.shutil, "which", lambda _: "/usr/bin/tesseract")

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired("private text", 15)

    monkeypatch.setattr(parsing.subprocess, "run", timeout)
    with pytest.raises(ValueError, match="^ocr_timeout$"):
        parse("x.pdf", _pdf("20 100 200 80 re f"))


def test_package_and_markdown_security_limits():
    with pytest.raises(ValueError, match="^unsafe_package$"):
        source = _pdf("BT /F1 11 Tf 20 220 Td (Text) Tj ET", catalog="/AA << >>")
        parse("x.pdf", source)
    with pytest.raises(ValueError, match="^unsafe_asset$"):
        parse("a.md", b"A | B\n---|---\n1 | ![X](file:///x)")
    with pytest.raises(ValueError, match="^unsafe_asset$"):
        parse("a.md", b"<img src='file:///x'>")


def test_pdf_real_text_tables_page_numbers_and_preview():
    data = _pdf(
        "BT /F1 20 Tf 20 270 Td (Section) Tj ET\n"
        "BT /F1 11 Tf 20 245 Td (Caution: sample) Tj ET\n"
        "BT /F1 11 Tf 20 225 Td (1. First) Tj ET\n"
        "BT /F1 11 Tf 20 205 Td (2. Second) Tj ET\n",
        "20 100 200 80 re S 120 100 m 120 180 l S 20 140 m 220 140 l S\n"
        "BT /F1 11 Tf 30 160 Td (Column A) Tj 100 0 Td (Column B) Tj ET\n"
        "BT /F1 11 Tf 30 120 Td (Left) Tj 100 0 Td (Right) Tj ET\n"
        "BT /F1 11 Tf 20 80 Td (Figure 1: test) Tj ET\n",
    )
    blocks = parse("a.pdf", data)
    steps = next(b for b in blocks if b.kind == "procedure")
    assert steps.page_start == steps.page_end == 1 and steps.section == "Section"
    assert steps.warnings == "Caution: sample" and "1. First\n\n2. Second" == steps.text
    table = next(b for b in blocks if b.kind == "table")
    assert table.page_start == table.page_end == 2
    assert table.text == "Column A | Column B\nLeft | Right"
    figure = blocks[-1].figures[0]
    assert figure.page == 2 and figure.caption == "Figure 1: test"
    assert figure.png.startswith(b"\x89PNG")


def test_pdf_ocr_fallback_and_no_partial_document(monkeypatch):
    data = _pdf("BT /F1 11 Tf 20 220 Td (Text) Tj ET", "20 100 200 80 re f")
    monkeypatch.setattr(parsing.shutil, "which", lambda name: None)
    with pytest.raises(ValueError, match="^ocr_unavailable$"):
        parse("scan.pdf", data)
    monkeypatch.setattr(parsing.shutil, "which", lambda name: "/usr/bin/tesseract")

    def fake_run(args, **kwargs):
        assert args == ["/usr/bin/tesseract", "stdin", "stdout", "-l", "eng"]
        assert kwargs["input"].startswith(b"\x89PNG") and kwargs["timeout"] == 15
        return subprocess.CompletedProcess(args, 0, b"TEST OCR\n\f")

    monkeypatch.setattr(parsing.subprocess, "run", fake_run)
    native, ocr = parse("scan.pdf", data)
    assert native.quality == "native" and ocr.quality == "ocr"
    assert ocr.page_start == 2 and ocr.text == "TEST OCR" and ocr.code is None
    assert ocr.figures[0].page == 2


@pytest.mark.parametrize(
    ("name", "data"),
    [
        ("../x.md", b"text"),
        ("x.txt", b"text"),
        ("x.pdf", b"%PDF-1.7"),
        ("x.docx", b"PK\x03\x04"),
        ("x.md", b"\x00"),
        ("x.md", b"\xff"),
        ("x.md", b"![x](https://example.invalid/x.png)"),
        ("x.md", b"![x](../../a.png)"),
        ("x.md", b"![x](data:image/png;base64,SGVsbG8=)"),
        ("x.md", b"%PDF-1.7"),
        ("x.csv", b"code,description\nX,X\nmissing"),
        ("x.csv", b"code,description\n=Y,a"),
        ("x.json", b'[{"section":"a","text":"first","text":"second"}]'),
        ("x.json", b'[{"section":"a","unknown":123}]'),
        ("x.json", b"[]"),
        ("x.md", b"# Heading only"),
        ("x.md", b"x" * (6 * 1024**2 + 1)),
    ],
)
def test_invalid_input(name, data):
    with pytest.raises(ValueError, match=r"^[a-z_]+$"):
        parse(name, data)


def test_docx_rejects_external_relationship():
    doc = Document()
    doc.add_paragraph("Sample")
    doc.part.relate_to("https://example.invalid", RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    with pytest.raises(ValueError, match="^unsafe_package$"):
        parse("a.docx", _document(doc))


@pytest.mark.parametrize(
    ("name", "data"),
    [
        ("../evil.xml", b"<r/>"),
        ("word/document.xml", b'<!DOCTYPE r [<!ENTITY e "secret">]><r>&e;</r>'),
        ("word/vbaProject.bin", b"macro"),
        ("word/document.xml", b"x" * 500_000),
    ],
)
def test_docx_member_validation(name, data):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(name, data)
    pattern = r"^(unsafe_package|unsafe_asset|invalid_document|document_limit)$"
    with pytest.raises(ValueError, match=pattern):
        parse("a.docx", stream.getvalue())
