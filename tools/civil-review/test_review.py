import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pymupdf as pdf
from audit import audit
from report import generate
from boundary import outline
from surfaces import scale_zones, triangulate


class ReviewTests(unittest.TestCase):
    def test_georeferenced_limit_requires_a_single_named_closed_path(self):
        with pdf.open() as doc:
            layer = doc.add_ocg("PROJECT BOUNDARY")
            page = doc.new_page(width=500,height=500)
            page.draw_polyline([(100,100),(400,100),(400,400),(100,400),(100,100)],oc=layer)
            self.assertIsNone(outline(doc))
            vp = doc.get_new_xref()
            doc.update_object(vp, """<< /Type /Viewport /BBox [0 0 500 500]
                /Measure << /Subtype /GEO /GCS << /EPSG 4326 >>
                /LPTS [0 0 0 1 1 1 1 0] /GPTS [38 -84 38.01 -84 38.01 -83.99 38 -83.99] >> >>""")
            doc.xref_set_key(page.xref, "VP", f"[{vp} 0 R]")
            self.assertEqual(outline(doc)["ring"][0],[-83.998,38.008])
            doc.xref_set_key(vp, "Measure/GCS/EPSG", "3857")
            self.assertIsNone(outline(doc))

    def test_only_disturbed_acres(self):
        rows = [
            (1, None, v, "PDF text")
            for v in (
                "Total site area: 90 AC",
                "Disturbed area: 1.80 acres",
                "Disturbed area: 1.69 ac",
            )
        ]
        _, records = audit({"landDisturbanceArea": "1.8 AC"}, rows)
        self.assertEqual([x[2] for x in records], ["Same value", "Different value"])
        _, records = audit({"landDisturbanceArea": "estimated 1-2 AC"}, rows)
        self.assertEqual({x[2] for x in records}, {"Check order value"})

    def test_direction_is_significant(self):
        rows = [(1, None, "35 Main Street NE", "PDF text")]
        _, records = audit({"projectAddress": "35 Main St N"}, rows)
        self.assertEqual(records[0][2], "Check candidate")

    def test_rotated_citation_and_read_only_output(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d) / "plan.pdf", Path(d) / "review.html"
            with pdf.open() as doc:
                page = doc.new_page()
                for i, text in enumerate(
                    [
                        "PRELIMINARY",
                        "Disturbed area: 1.8 AC",
                        "Construction entrance",
                        "Silt fence",
                        "Drainage area",
                        "Proposed grading",
                    ]
                ):
                    page.insert_text((32, 50 + 20 * i), text)
                page.set_rotation(90)
                doc.save(src)
            original = src.read_bytes()
            order = {
                "projectName": "</script><script>window.injected=true</script>",
                "landDisturbanceArea": "1.69",
                "projectDescription": "grading",
                "sequenceActivities": "Install silt fence",
            }
            with patch("report.shutil.which", return_value=None):
                data = generate(order, src, dst)
                before = dst.read_bytes()
                with self.assertRaises(FileExistsError):
                    generate(order, src, dst)
            self.assertEqual(before, dst.read_bytes())
            self.assertEqual(original, src.read_bytes())
            self.assertNotIn(order["projectName"], dst.read_text())
            self.assertIsNone(data["surface"])
            self.assertTrue(data["warnings"])
            self.assertEqual(
                {r["topic"] for r in data["maps"][0]["refs"]},
                {"Access", "Drainage", "Silt fence"},
            )
            item = data["checks"][0]["items"][0]
            self.assertEqual(item["state"], "Different value")
            self.assertIn("Preliminary", item["ref"]["method"])
            self.assertGreater(item["ref"]["pin"][0], 0.8)
            self.assertTrue(all(0 <= point <= 1 for point in item["ref"]["pos"]))
            self.assertTrue(item["ref"]["image"].startswith("data:image/jpeg;base64,"))
            self.assertTrue(
                any(
                    x["state"] == "Mentioned in both"
                    for x in data["checks"][3]["items"]
                )
            )

    def test_unusable_pdf_does_not_create_report(self):
        with tempfile.TemporaryDirectory() as d:
            src, dst = Path(d) / "plan.pdf", Path(d) / "report.html"
            src.write_bytes(b"%PDF-1.6 broken")
            with self.assertRaises(pdf.FileDataError):
                generate({}, src, dst)
            self.assertFalse(dst.exists())

    def test_scale_from_ticks_and_rejection_of_unsupported_surfaces(self):
        words = [
            (0, 0, 20, 10, "GRAPHIC"),
            (0, 15, 4, 20, "0"),
            (72, 15, 76, 20, "10"),
            (144, 15, 148, 20, "20"),
        ]
        self.assertEqual(scale_zones(None, words)[0][-1], 7.2)
        pts = [(x * 10, y * 10, 100 + x * 0.1) for x in range(3) for y in range(3)]
        self.assertTrue(triangulate(pts, 1, False))
        self.assertFalse(triangulate(pts, 0, False))
        self.assertFalse(triangulate(pts[:3], 1, False))
        self.assertFalse(triangulate([(x, y, 100 + x) for x, y, z in pts], 1, False))
        self.assertFalse(
            triangulate([(x * 50, y * 50, z) for x, y, z in pts], 1, False)
        )


if __name__ == "__main__":
    unittest.main()
