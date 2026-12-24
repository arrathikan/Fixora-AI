"""Synchronous, offline extraction for the isolated knowledge worker."""

import binascii
import csv
import io
import json
import math
import posixpath
import re
import shutil
import subprocess
import zipfile
from contextlib import closing
from dataclasses import dataclass, field
from statistics import median

import pdfplumber
import pypdfium2 as pdfium
from defusedxml.ElementTree import fromstring
from docx import Document
from docx.table import Table
from PIL import Image

_MIB = 1024**2
_STEP = re.compile(r"^(?:step\s+)?\d+[.)\]:-]\s+", re.I)
_WARNING = re.compile(r"^[>*_!⚠#\s-]*(?:warning|caution|danger|safety|important|hazard)\b", re.I)
_CAPTION = re.compile(r"^(?:fig(?:ure)?\.?|diagram|illustration)\s+\S+", re.I)
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]")


@dataclass
class Figure:
    caption: str
    page: int | None
    png: bytes


@dataclass
class Block:
    text: str
    section: str
    page_start: int | None
    page_end: int | None
    kind: str
    warnings: str | None = None
    code: str | None = None
    figures: list[Figure] = field(default_factory=list)
    quality: str = "native"


class _Invalid(ValueError):
    """Only these fixed failure codes may cross the worker boundary."""


def _check(ok: object, code: str = "invalid_document") -> None:
    if not ok:
        raise _Invalid(code)


def _string(value: object, limit: int = 100_000) -> str:
    _check(isinstance(value, str) and not _CONTROL.search(value))
    _check(len(value) <= limit, "document_limit")
    value.encode("utf-8")  # Reject unpaired JSON surrogates.
    return value.strip()


def _tokens(text: str) -> int:
    # Approximate long identifiers and unsegmented text as well as punctuation.
    return sum((len(token) + 3) // 4 for token in re.findall(r"\w+|[^\w\s]", text))


class _Chunks:
    def __init__(self, size: int, overlap: int):
        self.size = size
        self.overlap = overlap
        self.blocks: list[Block] = []
        self.path: dict[int, str] = {}
        self.warnings: dict[int, list[str]] = {}
        self.page: int | None = None
        self.quality = "native"
        self.assets = self.asset_bytes = self.chars = 0
        self.pending: list[str] = []
        self.kind = "text"
        self.in_warning = False

    def heading(self, title: str, level: int) -> None:
        self.flush()
        title = _string(title, 240)
        _check(title and 1 <= level <= 9)
        # A dedicated safety section often immediately precedes its sibling procedure.
        if self.in_warning and max(self.path) == level:
            self.warnings.setdefault(level - 1, []).extend(self.warnings.pop(level, []))
        self.path = {k: v for k, v in self.path.items() if k < level}
        self.path[level] = title
        self.warnings = {k: v for k, v in self.warnings.items() if k < level}
        self.in_warning = bool(_WARNING.match(title))
        if self.in_warning:
            self.warnings[level] = [title]

    def emit(
        self, text: str, kind: str, *, code: str | None = None, figures: list[Figure] | None = None
    ) -> None:
        text = _string(text)
        context = "\n".join(w for group in self.warnings.values() for w in group)
        section = " > ".join(self.path.values())
        _check(text and len(section) <= 500 and len(context) <= 4000, "document_limit")
        self.chars += len(text) + len(context)
        _check(len(text) <= 16000 and self.chars <= 2_000_000, "document_limit")
        _check(len(self.blocks) < 256, "chunk_limit")
        self.blocks.append(
            Block(
                text,
                section,
                self.page,
                self.page,
                kind,
                context or None,
                code,
                figures or [],
                self.quality,
            )
        )

    def flush(self) -> None:
        if self.pending:
            self.emit("\n\n".join(self.pending), self.kind)
            self.pending.clear()

    def paragraph(self, text: str) -> None:
        text = _string(text)
        if not text:
            return
        if (self.in_warning and not _STEP.match(text)) or _WARNING.match(text):
            self.flush()
            group = self.warnings.setdefault(max(self.path, default=0), [])
            _check(sum(map(len, group)) + len(text) <= 4000, "document_limit")
            group.append(text)
            self.emit(text, "warning")
            return
        kind = "procedure" if _STEP.match(text) else "text"
        if self.kind != kind:
            self.flush()
            self.kind = kind
        if kind == "procedure" or _CAPTION.match(text):
            self.add_unit(text)
            return
        # Prefer whole paragraphs, then sentences, then word boundaries.
        if _tokens(text) <= self.size:
            self.add_unit(text)
            return
        for sentence in re.split(r"(?<=[.!?])\s+", text):
            if _tokens(sentence) <= self.size:
                self.add_unit(sentence)
                continue
            words = []
            count = 0
            for word in sentence.split():
                cost = _tokens(word)
                if count + cost > self.size and words:
                    self.add_unit(" ".join(words))
                    # Retain a bounded suffix even if a single sentence fills a block.
                    self.flush()
                    count = 0
                    keep = 0
                    for previous in reversed(words):
                        extra = _tokens(previous)
                        if count + extra > min(self.overlap, self.size - cost):
                            break
                        count += extra
                        keep += 1
                    words = words[len(words) - keep :]
                count += cost
                words.append(word)
            self.add_unit(" ".join(words))

    def add_unit(self, text: str) -> None:
        if self.pending and _tokens("\n".join(self.pending)) + _tokens(text) > self.size:
            tail = []
            budget = min(self.overlap, self.size - _tokens(text))
            for unit in reversed(self.pending):
                budget -= _tokens(unit)
                if budget < 0:
                    break
                tail.append(unit)
            self.flush()
            self.pending = tail[::-1]
        self.pending.append(text)

    def table(self, rows: list[list[str]]) -> None:
        self.flush()
        _check(rows and 1 <= len(rows[0]) <= 100)
        lines = []
        for row in rows:
            _check(len(row) == len(rows[0]))
            lines.append(
                " | ".join(_string(cell).replace("|", r"\|").replace("\n", r"\n") for cell in row)
            )
        group = lines[:1]
        cost = _tokens(lines[0])
        for row in lines[1:]:
            if len(group) > 1 and cost + _tokens(row) > self.size:
                self.emit("\n".join(group), "table")
                group = lines[:1]
                cost = _tokens(lines[0])
            group.append(row)
            cost += _tokens(row)
        self.emit("\n".join(group), "table")

    def figure(self, caption: str, image: Image.Image) -> None:
        self.flush()
        _check(image.width * image.height <= 12_000_000, "document_limit")
        _check(self.assets < 64 and not getattr(image, "is_animated", False), "document_limit")
        pixels = image.convert("RGBA")
        pixels.info.clear()
        pixels.thumbnail((1800, 1800))
        out = io.BytesIO()
        pixels.save(out, "PNG")
        self.assets += 1
        self.asset_bytes += out.tell()
        _check(self.asset_bytes <= 20 * _MIB and out.tell() <= 2 * _MIB, "figure_limit")
        caption = _string(caption, 500)
        # Uncaptioned images need real adjacent source text for retrieval.
        if not caption and self.blocks and self.blocks[-1].page_end == self.page:
            previous = self.blocks[-1]
            if previous.section == " > ".join(self.path.values()):
                _check(len(previous.figures) < 16, "figure_limit")
                # Use a literal source label when the image has no caption.
                label = previous.section or previous.text.splitlines()[0][:500]
                previous.figures.append(Figure(label, self.page, out.getvalue()))
                if previous.kind == "text":
                    previous.kind = "diagram"
                return
        caption = caption or " > ".join(self.path.values())
        self.emit(
            caption,
            "diagram",
            figures=[Figure(caption, self.page, out.getvalue())],
        )

    def raster(self, caption: str, data: bytes) -> None:
        with Image.open(io.BytesIO(data), formats=("PNG", "JPEG")) as image:
            self.figure(caption, image)


def _record(chunks: _Chunks, record: dict) -> None:
    chunks.flush()
    _check({"code", "description"} <= record.keys() <= {"code", "description", "causes"})
    code = _string(record["code"], 40)
    description = _string(record["description"], 8000)
    causes = record.get("causes", "")
    if isinstance(causes, list):
        causes = "\n".join(_string(cause, 1000) for cause in causes)
    causes = _string(causes, 4000)
    _check(description and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9./:_+-]{0,39}", code))
    text = f"{code}: {description}"
    if causes:
        text += f"\nCauses: {causes}"
    chunks.emit(text, "error", code=code)


def _csv(chunks: _Chunks, text: str) -> None:
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    columns = [column.strip() for column in next(reader)]
    _check(columns in (["code", "description"], ["code", "description", "causes"]))
    for row in reader:
        if row:
            _record(chunks, dict(zip(columns, row, strict=True)))


def _unique(pairs: list[tuple]) -> dict:
    result = dict(pairs)
    _check(len(result) == len(pairs))
    return result


def _json(chunks: _Chunks, text: str) -> None:
    data = json.loads(text, object_pairs_hook=_unique)
    wrapper = None
    if isinstance(data, dict):
        _check(data.keys() in ({"sections"}, {"errors"}))
        wrapper, data = next(iter(data.items()))
    _check(isinstance(data, list) and data)
    for item in data:
        _check(isinstance(item, dict))
        if "code" in item:
            _check(wrapper != "sections")
            _record(chunks, item)
            continue
        _check(wrapper != "errors")
        _check(item.keys() <= {"section", "text", "steps", "warning", "table", "level"})
        _check("section" in item and item.keys() & {"text", "steps", "warning", "table"})
        level = item.get("level", 1)
        _check(type(level) is int)
        chunks.heading(item["section"], level)
        if "warning" in item:
            warning = _string(item["warning"])
            _check(warning)
            chunks.warnings[level] = [warning]
            chunks.emit(warning, "warning")
        if "text" in item:
            body = _string(item["text"])
            _check(body)
            chunks.paragraph(body)
        if "steps" in item:
            steps = item["steps"]
            _check(isinstance(steps, list) and steps)
            chunks.flush()
            chunks.kind = "procedure"
            for step in steps:
                step = _string(step)
                _check(step)
                chunks.add_unit(step)
        if "table" in item:
            rows = item["table"]
            _check(isinstance(rows, list) and all(isinstance(r, list) for r in rows))
            chunks.table(rows)


def _markdown(chunks: _Chunks, text: str) -> None:
    _check(not re.search(r"<[!/?a-zA-Z][^<>]*>", text), "unsafe_asset")
    lines = text.splitlines()
    paragraph = []

    def finish() -> None:
        chunks.paragraph("\n".join(paragraph))
        paragraph.clear()

    i = 0
    while i < len(lines):
        line = lines[i].strip()
        i += 1
        if not line:
            finish()
        elif heading := re.fullmatch(r"(#{1,6})\s+(.+)", line):
            finish()
            chunks.heading(heading[2], len(heading[1]))
        elif (
            i < len(lines)
            and re.fullmatch(r"=+|-+", lines[i].strip())
            and not (_WARNING.match(line) or _STEP.match(line))
        ):
            finish()
            chunks.heading(line, 1 if "=" in lines[i] else 2)
            i += 1
        elif "![" in line:
            finish()
            match = re.fullmatch(r"!\[([^\]]*)\]\(data:image/(png|jpeg);base64,([^)]+)\)", line)
            _check(match, "unsafe_asset")
            chunks.raster(match[1], binascii.a2b_base64(match[3], strict_mode=True))
        elif (
            "|" in line
            and i < len(lines)
            and re.fullmatch(r"\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?", lines[i].strip())
        ):
            finish()
            rows = [line]
            i += 1
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                _check("![" not in lines[i], "unsafe_asset")
                rows.append(lines[i].strip())
                i += 1
            chunks.table([re.split(r"(?<!\\)\|", row.strip("|")) for row in rows])
        else:
            if _STEP.match(line) or _WARNING.match(line) or _CAPTION.match(line):
                finish()
            paragraph.append(line)
    finish()


def _validate_package(content: bytes) -> None:
    _check(content.startswith(b"PK\x03\x04"))
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        entries = archive.infolist()
        _check(
            len(entries) <= 1000 and sum(i.file_size for i in entries) <= 32 * _MIB,
            "document_limit",
        )
        names = set()
        for info in entries:
            name = info.filename
            _check(
                name == info.orig_filename
                and "\\" not in name
                and ":" not in name
                and not name.startswith("/")
                and ".." not in name.split("/")
                and name.lower() not in names
                and not info.flag_bits & 1
                and info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                "unsafe_package",
            )
            names.add(name.lower())
            _check(info.file_size <= 300 * max(1, info.compress_size), "document_limit")
            data = archive.read(info)
            if info.is_dir():
                continue
            if name.lower().endswith((".xml", ".rels")):
                root = fromstring(data, forbid_dtd=True)
                for el in root.iter():
                    if "ContentType" in el.attrib:
                        _check(
                            "macroenabled" not in el.attrib["ContentType"].lower(), "unsafe_package"
                        )
                    if el.tag.endswith("}Relationship"):
                        target = el.get("Target", "")
                        base = posixpath.dirname(posixpath.dirname(name))
                        path = posixpath.normpath(posixpath.join(base, target))
                        _check(
                            el.get("TargetMode", "Internal") == "Internal"
                            and not re.search(r"[:\\%]", target)
                            and not target.startswith("//")
                            and not path.startswith("../"),
                            "unsafe_package",
                        )
                    _check(
                        not el.tag.endswith(("}altChunk", "}object", "}oleObject")),
                        "unsafe_package",
                    )
            else:
                _check(
                    name.startswith(("word/media/", "docProps/thumbnail."))
                    and name.lower().endswith((".jpg", ".jpeg", ".png")),
                    "unsafe_asset",
                )
        _check("word/document.xml" in names and "[content_types].xml" in names)


def _docx(chunks: _Chunks, content: bytes) -> None:
    _validate_package(content)
    document = Document(io.BytesIO(content))
    items = list(document.iter_inner_content())
    for index, item in enumerate(items):
        if isinstance(item, Table):
            _check(not item._tbl.xpath(".//w:tbl | .//a:blip"), "unsupported_structure")
            chunks.table([[cell.text for cell in row.cells] for row in item.rows])
            continue
        title = item.text.strip()
        style = item.style.name or ""
        if title and (heading := re.fullmatch(r"Heading ([1-9])", style)):
            chunks.heading(title, int(heading[1]))
        elif title and style == "Title":
            chunks.heading(title, 1)
        elif title and (style.startswith("List Number") or item._p.xpath("./w:pPr/w:numPr")):
            chunks.flush()
            chunks.emit(title, "procedure")
        elif title:
            chunks.paragraph(title)
        for blip in item._p.xpath(".//a:blip"):
            key = blip.get(
                "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed"
            )
            _check(key and key in document.part.related_parts, "unsafe_asset")
            props = blip.xpath(
                "ancestor::*[local-name()='inline' or local-name()='anchor']"
                "/*[local-name()='docPr']"
            )
            caption = props[0].get("descr", "") if props else ""
            following = items[index + 1] if index + 1 < len(items) else None
            if following is not None and not isinstance(following, Table):
                label = following.text.strip()
                if following.style.name == "Caption" or _CAPTION.match(label):
                    caption = label or caption
            chunks.raster(caption or title, document.part.related_parts[key].blob)


def _ocr(image: Image.Image) -> str:
    executable = shutil.which("tesseract")
    _check(executable, "ocr_unavailable")
    stream = io.BytesIO()
    image.save(stream, "PNG")
    try:
        result = subprocess.run(
            [executable, "stdin", "stdout", "-l", "eng"],
            input=stream.getvalue(),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=15,
            check=True,
            env={"OMP_THREAD_LIMIT": "1"},
        )
    except subprocess.TimeoutExpired:
        raise _Invalid("ocr_timeout") from None
    except (OSError, subprocess.CalledProcessError):
        raise _Invalid("ocr_failed") from None
    text = _string(result.stdout.decode().strip())
    _check(text, "ocr_empty")
    return text


def _render(pdf: pdfium.PdfDocument, index: int) -> Image.Image:
    with closing(pdf[index]) as page:
        width, height = page.get_size()
        _check(1 <= min(width, height) and max(width, height) <= 14400, "document_limit")
        scale = min(3, 3200 / max(width, height))
        _check(math.ceil(width * scale) * math.ceil(height * scale) <= 12_000_000, "document_limit")
        with closing(page.render(scale=scale, draw_annots=False)) as bitmap:
            return bitmap.to_pil().copy()


def _page(chunks: _Chunks, page, pdf: pdfium.PdfDocument) -> None:
    chunks.flush()
    chunks.page = page.page_number
    chunks.quality = "native"
    _check(len(page.chars) <= 100_000 and len(page.edges) <= 2000, "document_limit")
    if not any(c["text"].strip() for c in page.chars):
        image = _render(pdf, page.page_number - 1)
        if image.convert("L").getextrema()[0] >= 250:
            return
        chunks.quality = "ocr"
        lines = _ocr(image).splitlines()
        for line in lines:
            chunks.paragraph(line)
        chunks.figure(next((s for s in lines if _CAPTION.match(s)), ""), image)
        return

    tables = page.find_tables()
    _check(len(tables) <= 100, "document_limit")
    sizes = [c["size"] for c in page.chars]
    normal = median(sizes)
    elements = [(t.bbox[1], t.bbox[0], t) for t in tables]
    for line in page.extract_text_lines():
        x = (line["x0"] + line["x1"]) / 2
        y = (line["top"] + line["bottom"]) / 2
        if not any(t.bbox[0] <= x <= t.bbox[2] and t.bbox[1] <= y <= t.bbox[3] for t in tables):
            elements.append((line["top"], line["x0"], line))
    captions = []
    for _, _, element in sorted(elements, key=lambda e: e[:2]):
        if not isinstance(element, dict):
            chunks.table([[cell or "" for cell in row] for row in element.extract()])
            continue
        text = element["text"].strip()
        size = median(c["size"] for c in element["chars"])
        if _CAPTION.match(text):
            captions.append(text)
            chunks.paragraph(text)
        elif (
            size > normal * 1.15
            and len(text) <= 240
            and not _STEP.match(text)
            and not _WARNING.match(text)
        ):
            chunks.heading(text, 1 if size >= normal * 1.45 else 2)
        else:
            chunks.paragraph(text)
    # A page rendering retains vector lines, overlaid labels and multi-part images.
    if captions or page.images or page.curves or page.lines:
        chunks.figure("\n".join(captions), _render(pdf, page.page_number - 1))


def _pdf(chunks: _Chunks, content: bytes) -> None:
    _check(content.startswith(b"%PDF-") and b"%%EOF" in content[-1024:])
    with pdfium.PdfDocument(content) as pdf, pdfplumber.open(io.BytesIO(content)) as source:
        _check(0 < len(pdf) <= 200, "document_limit")
        _check(len(source.pages) == len(pdf))
        _check(not source.doc.encryption, "encrypted_document")
        _check(source.doc.is_extractable, "restricted_document")
        _check(not source.doc.catalog.keys() & {"OpenAction", "AA", "AcroForm"}, "unsafe_package")
        for page in source.pages:
            with closing(page):
                _check("AA" not in page.page_obj.attrs, "unsafe_package")
                _page(chunks, page, pdf)


def parse(
    filename: str, content: bytes, *, chunk_tokens: int = 520, overlap: int = 40
) -> list[Block]:
    """Extract a complete document or raise a fixed, non-sensitive ValueError."""
    try:
        _check(
            isinstance(filename, str)
            and len(filename) <= 180
            and ".." not in filename
            and not filename.startswith(".")
            and re.fullmatch(r"[\w .()-]+\.\w+", filename),
            "invalid_filename",
        )
        _check(isinstance(content, bytes) and 0 < len(content) <= 6 * _MIB, "document_limit")
        _check(
            type(chunk_tokens) is int
            and type(overlap) is int
            and 0 <= overlap < chunk_tokens <= 4096,
            "invalid_chunk_config",
        )
        chunks = _Chunks(chunk_tokens, overlap)
        extension = filename.rsplit(".", 1)[1].lower()
        if extension == "pdf":
            _pdf(chunks, content)
        elif extension == "docx":
            _docx(chunks, content)
        else:
            handler = {"md": _markdown, "markdown": _markdown, "json": _json, "csv": _csv}
            _check(extension in handler, "unsupported_format")
            _check(not content.startswith((b"PK\x03\x04", b"%PDF-")))
            text = content.decode("utf-8-sig")
            _check(not _CONTROL.search(text))
            handler[extension](chunks, text)
        chunks.flush()
        _check(chunks.blocks, "empty_document")
        return chunks.blocks
    except _Invalid:
        raise
    except Exception:
        # Decoder messages often contain source fragments, filenames or XML.
        raise ValueError("invalid_document") from None
