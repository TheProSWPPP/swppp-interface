"""Conservative terrain extraction from PDF-native grade callouts and labelled contours."""

import math
import re
from collections import Counter, defaultdict

import numpy as np
import pymupdf as pdf
from scipy.spatial import Delaunay, QhullError, cKDTree


# Preserve sheet coordinates, including pages stored sideways.
def paths(page):
    m = page.rotation_matrix
    for v in page.get_drawings():
        items = v["items"]
        if not items:
            continue
        if len(items) == 1 and items[0][0] == "c":
            yield "curve", [tuple(q * m) for q in items[0][1:]]
        elif all(item[0] == "l" for item in items):
            yield "line", [tuple(q[1] * m) for q in items] + [tuple(items[-1][2] * m)]


def scale_zones(page, words):
    # A bar must have at least three consistent ticks on one line.
    scales = []
    for x, y, r, b, word in words:
        if word.upper() != "GRAPHIC":
            continue
        ticks = defaultdict(list)
        for l, t, u, v, s in words:
            if (
                x - 140 < l < x + 360
                and abs(t - y) < 55
                and re.fullmatch(r"\d{1,3}", s)
            ):
                ticks[round(t)].append(((l + u) / 2, int(s)))
        for line in ticks.values():
            pts = sorted(line)
            for i, (l, k) in enumerate(pts):
                group = pts[i : i + 3]
                if len(group) < 3 or k:
                    continue
                a, b = group[1:]
                if (
                    a[1]
                    and b[1] > a[1]
                    and abs((a[0] - l) / a[1] - (b[0] - l) / b[1]) < 0.12
                ):
                    scales.append((l, y, round((b[0] - l) / b[1], 3)))
    if len(scales) == 1:
        return scales
    # Ignore title block scales when an enlargement has its own local scale.
    explicit = []
    for row in page.get_text("dict", flags=pdf.TEXTFLAGS_TEXT)["blocks"]:
        for line in row.get("lines", []):
            t = "".join(s["text"] for s in line["spans"])
            m = re.search(r'1["”]\s*=\s*(\d{1,3})\s*[’\']', t)
            if m and int(m[1]):
                r = pdf.Rect(line["bbox"]) * page.rotation_matrix
                if r.y0 < page.rect.height * 0.91:
                    explicit.append((r.x0, r.y0, 72 / int(m[1])))
    return explicit if len(explicit) <= 6 else []


def evidence(page):
    m = page.rotation_matrix
    w = [(*list(pdf.Rect(q[:4]) * m), q[4]) for q in page.get_text("words")]
    zones = scale_zones(page, w)
    if not zones:
        return []
    cross = set()
    leaders = []
    curves = []
    chains = []
    for kind, ps in paths(page):
        if kind == "curve":
            curves.append(ps)
            continue
        if len(ps) == 2:
            (x, y), (u, v) = ps
            if 4 < abs(x - u) < 10 and abs(abs(x - u) - abs(y - v)) < 0.22:
                cross.add((round((x + u) / 2, 1), round((y + v) / 2, 1)))
        if (
            len(ps) == 3
            and abs(ps[1][1] - ps[2][1]) < 0.08
            and 4 < abs(ps[1][0] - ps[2][0]) < 35
        ):
            leaders.append((ps[0], ps[2]))
        if len(ps) > 4 and math.dist(ps[0], ps[-1]) > 35:
            chains.append(ps)
    if cross:
        tree = cKDTree(list(cross))
        for a, b, c, d in curves:
            if abs(c[1] - d[1]) < 0.2 and tree.query(a)[0] < 0.3:
                leaders.append((a, d))
    grouped = defaultdict(dict)
    if len(leaders) > 1:
        tree = cKDTree([b for a, b in leaders])
        for i, (l, t, r, b, s) in enumerate(w):
            if not i or not re.fullmatch(r"\d{1,4}\.\d\d", s):
                continue
            u, v, end, _, prefix = w[i - 1]
            if (
                prefix not in ("TP", "SW", "TP/SW", "G", "P", "S", "BR", "TR", "EL")
                or abs(v - t) > 1.1
                or abs(end - l) > 7
            ):
                continue
            candidates = {}
            for edge in (u, r):
                ds, ids = tree.query((edge, (t + b) / 2), k=2)
                for d, j in zip(ds, ids):
                    candidates[j] = min(d, candidates.get(j, math.inf))
            (d, j), (next_d, _) = sorted((d, j) for j, d in candidates.items())[:2]
            if d > 3.6 or next_d - d <= 1:
                continue
            x, y = leaders[j][0]
            eligible = [
                (math.hypot(x - a, y - b), k)
                for k, (a, b, _) in enumerate(zones)
                if len(zones) == 1 or y <= b + 10
            ]
            if not eligible:
                continue
            k = min(eligible)[1]
            points = grouped[k]
            key = (round(x, 2), round(y, 2))
            if key in points and (not points[key] or points[key][2] != float(s)):
                points[key] = None
            else:
                points[key] = [x, y, float(s), [u, t, r, b], prefix + " " + s]
    result = []
    for k, points in grouped.items():
        found = [p for p in points.values() if p]
        if len(found) >= 6:
            result.append((found, zones[k][2], False))
    if result or len(zones) != 1:
        return result
    numbers = [
        ((l + r) / 2, (t + b) / 2, float(s), [l, t, r, b], s)
        for l, t, r, b, s in w
        if re.fullmatch(r"\d{2,4}", s)
    ]
    if not numbers:
        return []
    tree = cKDTree([p[:2] for p in numbers])
    pts = []
    for chain in chains:
        dist, idx = tree.query([chain[0], chain[-1]])
        if (
            max(dist) > 11
            or idx[0] == idx[1]
            or numbers[idx[0]][2] != numbers[idx[1]][2]
        ):
            continue
        z, box, s = numbers[idx[0]][2:]
        pts.extend([[x, y, z, box, s] for x, y in chain])
    if len({p[2] for p in pts}) >= 3 and len(pts) <= 10000:
        result.append((pts, zones[0][2], True))
    return result


def triangulate(points, scale, contours):
    if not 0.1 < scale < 80 or len(points) > 10000:
        return []
    xy = np.array([p[:2] for p in points]) / scale
    try:
        mesh = Delaunay(xy)
    except QhullError:
        return []
    limit = 100 if contours else 44
    triangles = []
    for abc in mesh.simplices:
        a, b, c = xy[abc]
        ab, bc, ac = math.dist(a, b), math.dist(b, c), math.dist(a, c)
        area = abs(np.linalg.det(np.array([b - a, c - a]))) * 0.5
        if (
            area < 0.2
            or max(ab, bc, ac) > limit * 1.6
            or ab * bc * ac / (4 * area) > limit
        ):
            continue
        z = [points[i][2] for i in abc]
        dz = max(z) - min(z)
        if contours and (dz == 0 or dz > 1.01):
            continue
        gx, gy = np.linalg.solve(np.array([b - a, c - a]), [z[1] - z[0], z[2] - z[0]])
        if math.hypot(gx, gy) > 0.35:
            continue
        triangles.append(abc.tolist())
    return triangles if len(triangles) >= 4 else []


def terrain(doc, rows):
    scores = Counter()
    for pg, box, s, method in rows:
        if method != "PDF text":
            continue
        if re.search(r"\bGRADING\b", s, re.IGNORECASE) and re.search(
            r"PLAN|ENLARGEMENT|SITE", s, re.IGNORECASE
        ):
            scores[pg] += 25
        if re.match(r"^(TP|SW|P|TR|G|BR|S|EL)\s+\d+\.\d\d\b", s):
            scores[pg] += 2
    best = None
    for pg, score in scores.most_common(5):
        if score < 12:
            continue
        for pts, scale, contour in evidence(doc[pg - 1]):
            tris = triangulate(pts, scale, contour)
            if not tris:
                continue
            ids = sorted({i for tri in tris for i in tri})
            if (
                len(ids) < 6
                or max(pts[i][2] for i in ids) - min(pts[i][2] for i in ids) < 0.05
            ):
                continue
            if best and len(ids) <= len(best["points"]):
                continue
            index = {i: j for j, i in enumerate(ids)}
            best = {
                "page": pg,
                "scale": scale,
                "contours": contour,
                "points": [pts[i] for i in ids],
                "tri": [[index[i] for i in t] for t in tris],
            }
    return best
