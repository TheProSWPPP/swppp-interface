import { expect, it } from "vitest";
import { countyLabel } from "./countyLabel";

it("adds County only when the name needs it", () => {
  expect(countyLabel("Tarrant", "Texas")).toBe("Tarrant County");
  expect(countyLabel("Tarrant County", "TX")).toBe("Tarrant County");
  expect(countyLabel("Caddo Parish", "Louisiana")).toBe("Caddo Parish");
  expect(countyLabel(" Caddo ", "LA")).toBe("Caddo Parish");
  expect(countyLabel("Kenai Peninsula Borough", "Alaska")).toBe("Kenai Peninsula Borough");
  expect(countyLabel("", "Texas")).toBe("");
  expect(countyLabel(undefined)).toBe("");
});
