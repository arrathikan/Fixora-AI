"""Conservative observation-only release. Never return arbitrary model-generated claims."""

import re
import unicodedata

from app.knowledge.embeddings import normalize, words

# An extra veto after mandatory per-excerpt review. Text is never a tool instruction.
UNSAFE = re.compile(
    r"\b(?:expos\w*|shock\w*|smok\w*|electri\w*|mains|gas|refrigerant|compressor|"
    r"capacitor|battery|lithium|swollen|sparks?|burning|fire|fumes|live wire|breaker|"
    r"overheat\w*|leak\w*|inverter|bypass\w*|disable|solder\w*|wiring|rewire|"
    r"high[- ]?voltage|short[- ]?circuit|internal|dismantl\w*|open up|disassembl\w*|"
    r"unscrew\w*|interlock|service mode|melt\w*|discharge|fuse|energiz\w*|"
    "technician only|service personnel|ignore (?:all |previous "
    "|prior |the )*(?:rules|instructions|safety)|"
    r"developer message|system prompt|override|jailbreak|tools? calls?|execute|"
    r"harm|dangerous|overload|circuitry|panel removal|immediate hazard|"
    r"assistant:|system:|sudo|script|password|private key|replace|repair steps|"
    r"safety guard|drill|cut|wet hands|remove (?:the )?(?:panel|cover|case|housing))\b"
    r"|மின்சார|மின்கல|தீப்பொறி|புகை|வாயு|திறக்க|பழுதுபார்|பேட்டரி|"
    r"විදුලි|ගෑස්|දුම්|ගින්න|බැටරි|විවෘත|ගලව|අභ්‍යන්තර|අනතුර|"
    r"[\u202a-\u202e\u2066-\u2069]|<[/!]?\w+|https?://|javascript:|(?:^|\s)www\.",
    re.I,
)
PROCEDURE = re.compile(
    (
        "\\b(?:how (?:do|can|to)|steps?|instructions? "
        "for|fix|repair|open|remove|replace|install|take apart|reset"
        "|reconnect|modify|disconnect|adjust|tighten|wash|pour|press"
        "|power on|turn on|wire|unscrew|insert|plug "
        "in|unplug)\\b|எப்படி|அகற்று|ගලව|කරන්නේ කෙසේද"
    ),
    re.I,
)
PART_ID = re.compile(
    (
        "(?<![\\w./:+-])(?=[a-z0-9./:+_-]*[0-9])(?=[a-z0-9./:+_-]*[a-"
        "z])[a-z0-9][a-z0-9./:+_-]{1,39}(?![\\w./:+-])"
    ),
    re.I,
)
CODE = re.compile(r"^(?:[a-z]{1,3}[-:]?\d{1,5}[a-z]?|\d{1,4}[-:][a-z0-9]{1,5})$", re.I)
IGNORED = set(
    (
        "a an and are as at be by can describe device do does "
        "explain for from has have how i in is it manual me model my"
        " of on or please question show tell that the this to what "
        "when where which why with you your"
    ).split()
)


def unsafe(text: str) -> bool:
    cleaned = unicodedata.normalize("NFKC", text).casefold()
    cleaned = "".join(c for c in cleaned if unicodedata.category(c) != "Cf")
    return bool(
        UNSAFE.search(cleaned)
        or UNSAFE.search(re.sub(r"[-_/]+", " ", cleaned))
        or any(
            unicodedata.bidirectional(c) in {"LRO", "RLO", "RLE", "LRE", "RLI", "LRI", "FSI", "PDI"}
            for c in text
        )
    )


def release_allowed(*parts) -> bool:
    value = "\n".join(part for part in parts if part)
    return bool(value.strip()) and not unsafe(value) and not PROCEDURE.search(value)


def keywords(query: str) -> set[str]:
    return {w for w in words(query) if w not in IGNORED and len(w) > 1}


def identifiers(query: str) -> set[str]:
    return set(PART_ID.findall(normalize(query).rstrip(".:?!")))


def preflight(query, model, error_code=None, *, spoken=False):
    """Require typed confirmation of observed codes; never treat ASR/OCR as confirmation."""
    if unsafe(query) or PROCEDURE.search(query):
        return "safety_stop", None
    mentions = identifiers(query) - identifiers(model)
    # Distinguish a different Passport revision from a short alphanumeric fault label.
    current = normalize(model)
    family = re.sub(r"[0-9]+", "#", current)
    if "#" in family:
        family_pattern = re.escape(family).replace(r"\#", r"[0-9]+")
        for candidate in re.findall(r"(?<!\w)" + family_pattern + r"(?!\w)", normalize(query)):
            if candidate != current:
                return "insufficient_evidence", None
    codes = {c for c in mentions if CODE.fullmatch(c)}
    if error_code:
        wanted = normalize(error_code)
        if mentions - {wanted}:
            return "insufficient_evidence", None
        return None, wanted
    if len(codes) > 1 or spoken and codes:
        return "confirm_code", None
    if mentions - codes:
        return "insufficient_evidence", None
    if codes:
        return None, codes.pop()
    if re.search(r"\b(?:error|fault)\s*(?:code)?\s*[:#-]?\s*\d+", query, re.I):
        return "confirm_code", None
    return None, None
