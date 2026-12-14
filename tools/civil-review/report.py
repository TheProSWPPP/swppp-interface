"""Generate one self-contained, private report. No network, database or API key."""

import base64
import json
import re
import shutil
import sys
from collections import Counter
from pathlib import Path

import pymupdf as pdf
from audit import audit, lines
from boundary import outline
from surfaces import terrain

WATER = {
    "Access": r"\b(?:construction (?:access|entrance)|vehicle tracking control)\b",
    "Silt fence": r"\b(?:silt fence|sediment control fence|filter fabric fence)\b",
    "Inlet protection": r"\binlet protection\b",
    "Washout": r"\bwashout\b",
    "Filter sock": r"\bfilter sock\b",
    "Drainage": r"\b(?:drainage patterns?|flow direction|flow line|flowline|drainage plan|drainage area)\b",
    "Swale or pond": r"\b(?:swale|detention pond|retention pond)\b",
    "Inlet": r"\b(?:grate inlet|curb inlet|catch basin)\b",
    "Erosion controls": r"\berosion (?:and sediment )?control\b",
}


def image(page, clip, width):
    ratio = min(7, width / max(clip.width, clip.height * 0.65))
    pix = page.get_pixmap(
        matrix=pdf.Matrix(ratio, ratio), clip=clip, colorspace=pdf.csGRAY
    )
    return (
        "data:image/jpeg;base64,"
        + base64.b64encode(pix.tobytes("jpg", jpg_quality=80)).decode()
    )


def cite(doc, row):
    number, box, label, method = row
    page = doc[number - 1]
    rect = pdf.Rect(box) & page.rect
    if rect.is_empty:
        return None
    pad = max(12, 0.19 * max(rect.width, rect.height))
    clip = (
        pdf.Rect(rect.x0 - pad, rect.y0 - pad, rect.x1 + pad, rect.y1 + pad) & page.rect
    )
    return {
        "page": number,
        "label": label,
        "method": method,
        "image": image(page, clip, 860),
        "pos": [
            (rect.x0 - clip.x0) / clip.width,
            (rect.y0 - clip.y0) / clip.height,
            rect.width / clip.width,
            rect.height / clip.height,
        ],
        "pin": [
            (rect.x0 + rect.x1) / 2 / page.rect.width,
            (rect.y0 + rect.y1) / 2 / page.rect.height,
        ],
    }


def water(doc, rows):
    best = {}
    for row in rows:
        number, _box, text, method = row
        if len(text) > 160 or "://" in text or ".dwg" in text.lower():
            continue
        for key, pattern in WATER.items():
            if not re.search(pattern, text, re.IGNORECASE):
                continue
            score = (
                len(text)
                + 60
                * bool(
                    re.search(
                        r"\b(?:detail|legend|typical|index)\b", text, re.IGNORECASE
                    )
                )
                + 20 * (method == "OCR")
            )
            if (number, key) not in best or score < best[number, key][0]:
                best[number, key] = (score, row)
    counts = Counter(p for p, k in best)
    pages = []
    for number, _ in counts.most_common(6):
        refs = []
        for (page, key), (score, row) in best.items():
            if page != number:
                continue
            ref = cite(doc, row)
            if ref:
                refs.append(dict(topic=key, **ref))
        if refs:
            page = doc[number - 1]
            pages.append(
                {"page": number, "refs": refs, "image": image(page, page.rect, 1450)}
            )
    return pages


def model(doc, rows):
    m = terrain(doc, rows)
    if not m:
        return None
    p = doc[m["page"] - 1]
    labels = {}
    points = []
    for x, y, z, box, txt in m["points"]:
        key = tuple(box)
        if key not in labels:
            labels[key] = cite(
                doc,
                (
                    m["page"],
                    box,
                    txt,
                    "Contour label" if m["contours"] else "Spot grade",
                ),
            )
        points.append([x, y, z, list(labels).index(key)])
    if not all(labels.values()):
        return None
    m["refs"] = list(labels.values())
    m["points"] = points
    left, top = min(t[0] for t in points), min(t[1] for t in points)
    right, bottom = max(t[0] for t in points), max(t[1] for t in points)
    margin = max(right - left, bottom - top) * 0.09
    clip = (
        pdf.Rect(left - margin, top - margin, right + margin, bottom + margin) & p.rect
    )
    m["image"] = image(p, clip, 1250)
    m["bounds"] = list(clip)
    return m


def analyze(order, doc):
    if doc.needs_pass or not 1 <= len(doc) <= 400:
        raise ValueError("Review source manually")
    rows = list(lines(doc, []))
    warnings = []
    chars = Counter()
    for pg, box, t, mode in rows:
        chars[pg] += len(t)
    sparse = [i + 1 for i in range(len(doc)) if chars[i + 1] < 550]
    if sparse:
        if shutil.which("tesseract"):
            try:
                for r in lines(doc, sparse[:3]):
                    if r[-1] == "OCR":
                        rows.append(r)
            except Exception:  # noqa: BLE001 - optional layer failures must leave the audit usable
                warnings.append("OCR stopped early. Check image-only sheets manually.")
            if len(sparse) > 3:
                warnings.append(
                    "Only the first three sparse sheets received OCR. Check the remaining sheets manually."
                )
        else:
            warnings.append("OCR unavailable. Check image-only sheets manually.")
    preliminary = {
        pg
        for pg, _, t, _ in rows
        if re.fullmatch(r"PRELIMINARY[ .-]*", t, re.IGNORECASE)
    }
    fields, records = audit(order, rows)
    checks = []
    for field, value in fields.items():
        items = []
        for category, topic, state, row in records:
            if category != field:
                continue
            if row and row[0] in preliminary:
                row = (*row[:3], row[3] + " · Preliminary sheet")
            items.append(
                {"topic": topic, "state": state, "ref": cite(doc, row) if row else None}
            )
            if len(items) >= 18:
                warnings.append("Only the first 18 references per field are shown.")
                break
        checks.append({"field": field, "value": value, "items": items})
    maps = water(doc, rows)
    try:
        boundary = outline(doc)
    except Exception:
        boundary = None  # optional, never infer an outline from the page frame
    try:
        surface = model(doc, rows)
    except Exception:  # noqa: BLE001 - optional layer failures must leave the audit usable
        warnings.append(
            "Grading extraction failed. Inspect the grading sheet manually."
        )
        surface = None
    return {
        "name": order.get("projectName") or "Civil order",
        "pages": len(doc),
        "checks": checks,
        "maps": maps,
        "boundary": boundary,
        "surface": surface,
        "warnings": warnings,
    }


def generate(order, path, output):
    with pdf.open(path) as doc:
        data = analyze(order, doc)
    template = Path(__file__).with_name("report.html").read_text()
    encoded = json.dumps(data, ensure_ascii=True, separators=(",", ":")).replace(
        "<", "\\u003c"
    )
    with open(output, "x", encoding="utf-8") as f:
        f.write(template.replace("REVIEW_PAYLOAD", encoded))
    return data


if __name__ == "__main__":
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        resource.setrlimit(resource.RLIMIT_CPU, (210, 220))
        resource.setrlimit(resource.RLIMIT_FSIZE, (40 * 1024**2, 40 * 1024**2))
        resource.setrlimit(resource.RLIMIT_AS, (4 * 1024**3, 4 * 1024**3))
    generate(json.load(sys.stdin), sys.argv[1], sys.argv[2])
