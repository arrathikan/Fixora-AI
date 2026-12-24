# Knowledge ingestion

Only upload a source you have permission to store, index, excerpt **and display**, including any diagrams. An administrator must record the license or other grant, source type, permission confirmation, device scope, language, region and version. A manufacturer source requires an HTTPS provenance URL. The worker consumes the uploaded bytes offline. It never fetches the provenance URL or follows document links.

## Operator workflow

1. Configure the backend, migrate the database and provision the selected embedding model using the [local setup](../README.md). From `backend/`, run `uv sync --locked --python 3.12`. For scanned English PDFs, install a trusted Tesseract executable with the English trained data in the worker's executable search path. Verify with `tesseract --list-langs`.
2. Start `uv run --locked python -m app.knowledge.worker` separately from FastAPI. Add `--once` to attempt one queued job and exit. Each claim uses a lease. Timeout and transient infrastructure failures can retry up to three attempts. Parsing runs in a separate process with a temporary working directory, a restricted environment and resource limits. Deploy the worker under a dedicated low-privilege account with network egress denied for the parser.
3. Upload via the admin UI or `POST /api/v1/admin/knowledge/documents` with a JSON body matching [Upload](../backend/app/knowledge/contracts.py), including a plain filename and standard Base64 in `content_base64`. The decoded payload must be 1 byte to 6 MiB. Use a new version label for changed content. Reusing an identical checksum and label within the same document returns the existing version. Conflicting labels or checksums return HTTP 409.
4. Poll `GET /api/v1/admin/knowledge/jobs/{job_id}`. Inspect the version preview at `GET /api/v1/admin/knowledge/documents/{version_id}` and every linked figure at `GET /api/v1/admin/knowledge/figures/{figure_id}`. Compare the entire image, warnings, page boundaries, identifiers, model applicability, table headers and step order with the authorized original. Reject incomplete or ambiguous extraction.
5. Submit the decision, notes, risk and approved chunk IDs to the version's `/review` action. Maintenance approval requires a prerequisite warning. Explicitly `/publish` a reviewed version to activate it. Use `/archive` to withdraw it and `/reindex` for supported retry or index refresh operations. Device ownership, scope and release policy still apply at retrieval.

```mermaid
sequenceDiagram
    participant A as Knowledge administrator
    participant API as FastAPI
    participant DB as PostgreSQL
    participant W as Worker
    participant P as Parser subprocess
    A->>API: Submit authorized bytes and source metadata
    API->>DB: Store private version and queue job
    W->>DB: Claim job with lease
    W->>P: Pass bytes and chunk settings
    alt Parsing or processing fails
        W->>DB: Record retry or failure
    else Complete extraction
        P-->>W: Ordered blocks and PNGs
        W->>W: Prepare and reuse embeddings
        W->>DB: Store index and mark pending review
        A->>API: Inspect chunks and images, select approved evidence
        API->>DB: Record review
        A->>API: Publish reviewed version
        API->>DB: Activate version and archive predecessor
    end
```

## Input formats

Use a single basename of at most 180 characters with letters, numbers, spaces, underscores, periods, parentheses or hyphens. Leading dots, `..`, path separators and control characters are invalid. Use the lowercase suffixes below. Text must be UTF-8 with an optional BOM. Title, model, language and license belong to the upload metadata. Only PDF supplies physical page numbers.

| Suffix | Accepted structure and limits |
| --- | --- |
| `.pdf` | Unencrypted, extractable PDF with a PDF signature and EOF marker, 1–200 pages. Reject catalog open actions, additional actions and interactive forms. Text lines, font-size heading estimates, ruled tables and page previews follow page order. Each page has a one-based physical index. |
| `.docx` | Standard non-macro Word package with top-level body paragraphs, Title and Heading styles, lists, rectangular tables and embedded PNG/JPEG drawings. Reject external relationships including web hyperlinks, nested tables, drawings in tables, binary objects, DTDs, unsafe paths, encrypted entries and unsupported media. At most 1,000 ZIP entries, 32 MiB expanded and 300× expansion per entry. |
| `.md`, `.markdown` | ATX and Setext headings, blank-line paragraphs, numbered steps, pipe tables with a separator row and standalone embedded images. Use `![caption](data:image/png;base64,…)` or the JPEG equivalent on a single line. Path and URL images and HTML tags are rejected. Links in prose remain untrusted plain text. |
| `.csv` | Strict comma-separated rows with the header `code,description` or `code,description,causes` in that order. Use normal CSV quoting for embedded commas and newlines. Each nonempty row must match the header width. |
| `.json` | A nonempty array of records or an object containing only `sections` or `errors` with a nonempty array of the corresponding records. Reject duplicate keys and unknown fields. |

Error records require a string `code` and nonempty string `description` of at most 8,000 characters. The code starts with an ASCII letter or digit and may contain ASCII letters, digits and `./:_+-`, up to 40 characters total. Optional `causes` accepts a string or, in JSON, an array of strings up to 1,000 characters each. The joined field is limited to 4,000 characters. Only these structured records set the exact lookup identifier. Keep leading zeros and punctuation in quoted strings.

Each JSON section needs a nonempty `section` title and at least one of `warning`, `text`, `steps` or `table`. The optional integer `level` defaults to 1 and supports levels 1–9. Warning and text are strings. Steps are a nonempty ordered array of nonempty strings. A table is a rectangular array of string rows beginning with a header, with 1–100 columns. Extraction follows warning, text, steps, table order within a section. The following example only illustrates the schema.

```json
{
  "sections": [
    {
      "section": "Layout fixture",
      "level": 1,
      "warning": "Synthetic test content",
      "text": "Sample paragraph",
      "steps": ["First item", "Second item"],
      "table": [["Column A", "Column B"], ["Left", "Right"]]
    }
  ]
}
```

## Chunking and review boundaries

The synchronous [parser](../backend/app/knowledge/parsing.py) returns ordered blocks. The worker stores the document and model association separately from each block's heading path, page interval, quality, warnings, code and figures. Chunk size and overlap use a heuristic count of punctuation and four-character segments of words. The parser defaults to 520 and 40. The worker supplies its own configured values, initially 480 and 32. Overlap must be nonnegative and smaller than the target. Tune against reviewer-approved multilingual examples and the embedding tokenizer's actual truncation limit.

- Flush at section, page and content-type boundaries. Prefer whole paragraphs, sentences and finally words. Reuse a suffix of complete units where it fits. Keep numbered steps and error records intact even if they exceed the target. Repeat the first table row on each split.
- Carry recognized warning text into the relevant section and children. Dedicated warning sections can precede sibling procedures. Detection uses English markers and formatting heuristics. Include explicit JSON warnings or reviewer-supplied prerequisites for unrecognized language or layout.
- Return the entire result or fail with a fixed error code. The output is bounded to 256 blocks, 16,000 characters per block, 500 per section path, 4,000 per warning context and two million combined text and warning characters. Decoder errors map to `invalid_document`. The worker may map less common codes to `processing_failed`. Check for `ocr_unavailable`, malformed files and size limits before retrying.
- Figure extraction uses the original page or embedded raster. A PDF preview can contain multiple figures, unrelated text and labels. Review every visible region before approving its chunk. DOCX uses drawing descriptions or nearby captions. An uncaptioned image needs adjacent source text or a section title. The worker accepts up to 64 single-frame images, 12 megapixels before resizing, 1,800 pixels on the longest output side, 16 figures per block, 2 MiB per PNG and 20 MiB of PNGs per document. Pillow re-encodes pixels and drops source metadata.
- For a nonblank PDF page with no native text, PDFium renders a bounded image for local Tesseract via stdin and stdout with a 15-second timeout. The current command uses English data. Missing OCR, timeout or empty OCR fails the document. Review `quality=ocr` against the page image. OCR cannot establish an exact code association. Pages containing both native text and scanned areas require manual comparison.
- Check multicolumn ordering, borderless tables, repeated headers, list numbering and caption alignment manually. DOCX pagination, generated list labels, headers, footers, text boxes and tracked changes can differ from Word's displayed layout. Export a reviewed PDF when physical page citations matter. Scanned tables and figures need human interpretation. The parser supplies no authorization or semantic guarantee.

## Parser selection and redistribution

| Component | Choice and upstream terms |
| --- | --- |
| [pdfplumber](https://github.com/jsvine/pdfplumber) and [pdfminer.six](https://github.com/pdfminer/pdfminer.six) | MIT. Native characters, geometry, lines and tables. Retain upstream notices including bundled code notices. |
| [pypdfium2 and PDFium](https://pypdfium2.readthedocs.io/en/stable/readme.html#licensing) | Apache-2.0 or BSD-3-Clause bindings with BSD-style PDFium. Ship PDFium and all dependent license files included with the specific binary build. Follow the [render API](https://pypdfium2.readthedocs.io/en/stable/python_api.html) in one worker process at a time. |
| [python-docx](https://python-docx.readthedocs.io/en/latest/api/document.html) and [defusedxml](https://github.com/tiran/defusedxml) | [MIT](https://github.com/python-openxml/python-docx) and [PSF terms](https://github.com/tiran/defusedxml/blob/main/LICENSE). Inspect ZIP members and reject dangerous XML before reading the Word body in source order. |
| [Pillow](https://pillow.readthedocs.io/en/stable/about.html#license) | MIT-CMU. Restrict decoders and enforce a lower application pixel ceiling before loading the raster. |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | Optional Apache-2.0 command-line OCR. Include applicable notices for Leptonica, other binaries and trained data when redistributing. |

[PyMuPDF](https://pymupdf.readthedocs.io/en/latest/about.html#license-and-copyright) has AGPL or commercial licensing requirements. [Docling](https://github.com/docling-project/docling#license) uses MIT for its code with separately licensed models. The selected stack provides CPU extraction and page rendering without provisioning a layout model. Source-document rights require a separate review from software redistribution rights.

## Local verification

From `backend/` run the commands below against the locked environment.

```sh
uv run --locked ruff check app/knowledge/parsing.py tests/test_knowledge_parsing.py
uv run --locked pytest -q tests/test_knowledge_parsing.py
```

The tests generate synthetic PDF pages, Word packages and text records in memory. They exercise actual text extraction, rasterization and PNG decoding. The OCR command test substitutes a deterministic process response and separately simulates missing Tesseract. Real scan accuracy, manufacturer-specific coverage and human approval require authorized sources and independent review.
