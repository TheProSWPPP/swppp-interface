"""Conservative project outlines from explicitly tagged GeoPDF vector paths."""
import re

import numpy as np


def numbers(doc, ref, path, count):
    kind, raw = doc.xref_get_key(ref, path)
    if kind != "array":
        raise ValueError(path)
    values = np.array([float(v) for v in raw.strip("[]").split()])
    if len(values) != count or not np.isfinite(values).all():
        raise ValueError(path)
    return values


def outline(doc):
    # A page frame, property line, or generic CAD polyline is never a site limit.
    candidates = []
    for page in doc:
        kind, raw = doc.xref_get_key(page.xref, "VP")
        match = re.fullmatch(r"\[\s*(\d+)\s+0\s+R\s*\]", raw)
        if kind != "array" or not match or page.rotation:
            continue
        ref = int(match[1])
        if doc.xref_get_key(ref, "Measure/Subtype")[1] != "/GEO":
            continue
        if doc.xref_get_key(ref, "Measure/GCS/EPSG")[1] != "4326":
            continue
        x0, y0, x1, y1 = numbers(doc, ref, "BBox", 4)
        local = numbers(doc, ref, "Measure/LPTS", 8).reshape(4, 2)
        geo = numbers(doc, ref, "Measure/GPTS", 8).reshape(4, 2)
        if x1 <= x0 or y1 <= y0 or set(map(tuple, local)) != {(0,0),(0,1),(1,0),(1,1)}:
            continue
        basis = np.column_stack((local, np.ones(4)))
        transform = np.linalg.lstsq(basis, geo, rcond=None)[0]
        if np.max(np.abs(basis @ transform - geo)) > 0.00001:
            continue
        inverse = ~page.transformation_matrix
        for path in page.get_drawings():
            label = re.sub(r"[-_ ]+", " ", (path.get("layer") or "").upper()).strip()
            if label not in {"PROJECT BOUNDARY","LIMIT OF DISTURBANCE","LIMITS OF DISTURBANCE"}:
                continue
            items = path["items"]
            if len(items) == 1 and items[0][0] == "qu":
                quad = items[0][1]
                corners = [quad.ul, quad.ur, quad.lr, quad.ll, quad.ul]
                items = [("l", a, b) for a,b in zip(corners,corners[1:])]
            if not 3 <= len(items) <= 1500 or any(i[0] != "l" for i in items):
                return None
            points = [items[0][1]]
            for _, start, end in items:
                if abs(points[-1]-start) > 0.01:
                    return None
                points.append(end)
            if abs(points[-1]-points[0]) > 0.01:
                if not path.get("closePath"):
                    return None
                points.append(points[0])
            points[-1] = points[0]
            ring = []
            for p in points:
                x, y = p * inverse
                u, v = (x-x0)/(x1-x0), (y-y0)/(y1-y0)
                if not (0 <= u <= 1 and 0 <= v <= 1):
                    return None
                lat, lon = np.array([u,v,1.0]) @ transform
                ring.append([round(float(lon),7),round(float(lat),7)])
            area = sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(ring,ring[1:]))
            if abs(area) < 1e-10:
                return None
            candidates.append({"page":page.number+1,"ring":ring,"label":label})
    return candidates[0] if len(candidates)==1 else None
