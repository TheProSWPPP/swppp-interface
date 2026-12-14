import csv
import io
import re
import subprocess
from collections import defaultdict
from decimal import Decimal

import pymupdf as pdf

RULES = {
    "Disturbed acreage": ("landDisturbanceArea", "area"),
    "Site address": ("projectAddress", "address"),
    "Project scope": ("projectDescription", "scope"),
    "Construction activities": ("sequenceActivities", "activities"),
}
TOPICS = {
    "Project scope": {
        "Addition or expansion": r"\b(?:addition(?! to)|expansion(?! (?:and adhesive|anchor|joint|bolt))|add-on)\b",
        "Renovation": r"\brenovat\w*",
        "Scale house": r"\bscale\s*house\b",
        "Public safety": r"\bpublic safety (?:center|building|facility|campus)\b",
        "Grading": r"\b(?:grading|earthwork)\b",
        "Paving": r"\bpav(?:ing|ement)\b",
        "Drainage": r"\b(?:drainage|storm sewer|storm drain)\b",
        "Detention pond": r"\bdetention (?:pond|basin)\b",
        "Utilities": r"\butilit(?:y|ies)\b",
        "Building work": r"\b(?:future|new|proposed)\b.{0,50}\b(?:buildings?|bldgs?|structures?)\b",
    },
    "Construction activities": {
        "Demolition": r"\b(?:demo(?:lition)?|remov(?:e|al) of existing)\b",
        "Construction entrance": r"\b(?:construction (?:access|entrance)|vehicle tracking control)\b",
        "Silt fence": r"\b(?:silt fence|sediment control fence|filter fabric (?:barrier|fence))\b",
        "Inlet protection": r"\binlet protection\b",
        "Filter sock": r"\bfilter sock\b",
        "Washout": r"\bwashout\b",
        "Erosion controls": r"\b(?:erosion (?:and sediment )?control|perimeter bmps?)",
        "Compaction": r"\bcompact(?:ion|ed)?\b",
        "Stabilization": r"\b(?:stabili[sz]ation|permanent seeding|hydro.mulch)\b",
        "Temporary control removal": r"\b(?:remov.{0,32}(?:controls|bmps)|(?:temporary|erosion).{0,55}remov)",
    },
}
AREA = re.compile(
    r"\b(?:area of (?:land )?disturbance|(?:total )?disturbed area|(?:total )?area disturbed|(?:total )?land disturbance area|total disturbed acreage)\s*(?:is|=|:)?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(?:acres?|ac)\b",
    re.IGNORECASE,
)
STREET = re.compile(
    r"\b\d{1,6}(?:\s*[/&-]\s*\d{1,6})?\s+(?:[a-z0-9'.-]+\s+){0,6}(?:(?:avenue|ave)\s+[a-z]\b|(?:rd|road)\.?\s+(?:ct|court)|street|st|road|rd|court|ct|avenue|ave|drive|dr|way|lane|ln|blvd|boulevard|highway|hwy|parkway|pkwy)\b(?:\.?\s+(?:ne|nw|se|sw)\b)?",
    re.IGNORECASE,
)


def norm(s):
    words = {
        "street": "st",
        "road": "rd",
        "court": "ct",
        "avenue": "ave",
        "east": "e",
        "north": "n",
        "south": "s",
        "west": "w",
        "drive": "dr",
        "lane": "ln",
        "boulevard": "blvd",
        "parkway": "pkwy",
        "highway": "hwy",
    }
    return " ".join(words.get(t, t) for t in re.findall("[a-z0-9]+", s.lower()))


def lines(doc, ocr_pages):
    for p in doc:
        page = p.number + 1
        for b in p.get_text("dict", flags=pdf.TEXTFLAGS_TEXT)["blocks"]:
            for l in b.get("lines", []):
                t = " ".join("".join(z["text"] for z in l["spans"]).split())
                if t:
                    yield page, pdf.Rect(l["bbox"]) * p.rotation_matrix, t, "PDF text"
        if page in ocr_pages:
            k = min(3, 5700 / max(p.rect.width, p.rect.height))
            pix = p.get_pixmap(matrix=pdf.Matrix(k, k), colorspace=pdf.csGRAY)
            res = subprocess.run(
                ["tesseract", "stdin", "stdout", "--psm", "11", "tsv"],
                input=pix.tobytes("png"),
                capture_output=True,
                check=True,
                timeout=120,
            )
            groups = defaultdict(list)
            for w in csv.DictReader(io.StringIO(res.stdout.decode()), delimiter="\t"):
                if w.get("text", "").strip():
                    groups[(w["block_num"], w["par_num"], w["line_num"])].append(w)
            for group in groups.values():
                box = pdf.Rect()
                for w in group:
                    x, y, a, b = [
                        int(w[u]) / k for u in ["left", "top", "width", "height"]
                    ]
                    box |= pdf.Rect(x, y, x + a, y + b)
                yield page, box, " ".join(w["text"] for w in group), "OCR"


def audit(order, rows):
    fields = {
        k: str(next((order[t] for t in names if order.get(t) is not None), "")).strip()
        for k, names in RULES.items()
    }
    area, addr, *_ = fields.values()
    num = re.fullmatch(
        r"((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(?:ac|acres?)?\.?",
        area,
        re.IGNORECASE,
    )
    orderstreet = STREET.search(addr)
    records = []
    seen = set()
    candidates = []
    for row in rows:
        p, _box, t, _how = row
        for hit in AREA.finditer(t):
            val = hit[1].replace(",", "")
            if (val, p) in seen:
                continue
            seen.add((val, p))
            state = "Check order value"
            if num:
                state = (
                    "Same value"
                    if Decimal(num[1].replace(",", "")) == Decimal(val)
                    else "Different value"
                )
            records.append(("Disturbed acreage", val + " ac", state, row))
        for hit in STREET.finditer(t):
            st = norm(hit[0])
            tokens = st.split()
            if not tokens or re.search(
                "suite|engineering|copyright|tel[.:]", t, re.IGNORECASE
            ):
                continue
            similar = orderstreet and (
                tokens[0] in norm(addr).split()
                or len(
                    set(tokens)
                    & set(norm(addr).split())
                    - {"n", "s", "e", "w", "rd", "st", "ct", "dr", "ave", "blvd"}
                )
                > 0
            )
            if (
                similar
                or not addr
                or (
                    len(tokens) > 2
                    and len(t) < 110
                    and re.search(r"\b[A-Z]{2}\s+\d{5}\b", t)
                )
            ):
                candidates.append((st, hit[0], row))
    for st, txt, row in candidates:
        if st in seen:
            continue
        seen.add(st)
        records.append(
            (
                "Site address",
                txt,
                "Street matches"
                if orderstreet and st == norm(orderstreet[0])
                else "Check candidate",
                row,
            )
        )
    for field, items in TOPICS.items():
        for topic, pat in items.items():
            present = bool(re.search(pat, fields[field], re.IGNORECASE | re.DOTALL))
            options = [
                r
                for r in rows
                if re.search(pat, r[2], re.IGNORECASE)
                and not re.search(r"://|\\\\|\.dwg|\.rvt", r[2], re.IGNORECASE)
            ]
            if options:

                def general(r):
                    return bool(
                        re.search(
                            r"\b(?:if|unless|whenever|any|contractor|typical|local codes|applicable|as necessary|as required|all projects|may be)\b",
                            r[2],
                            re.IGNORECASE,
                        )
                    )

                best = max(
                    options,
                    key=lambda r: (
                        not general(r),
                        (
                            bool(
                                re.search(
                                    r"\b(?:proposed|install|construction|new|remove|shall)\b",
                                    r[2],
                                    re.IGNORECASE,
                                )
                            ),
                            r[3] == "PDF text",
                            -len(r[2]),
                        ),
                    ),
                )
                records.append(
                    (
                        field,
                        topic,
                        "General note, check applicability"
                        if general(best)
                        else "Mentioned in both"
                        if present
                        else "Drawing topic, check applicability",
                        best,
                    )
                )
            elif present:
                records.append((field, topic, "Order only, verify manually", None))
    return fields, records
