import { describe, expect, it } from "vitest";
import { hashBriefIdentity } from "../src/retention/ledger";
import { briefValueFromModel, jsonObjectFromModel } from "../src/draft/daily-brief";
import { categoryForTokyoDate, dailyIdentitySalt, tokyoDateKey } from "../src/draft/schedule";

describe("Tokyo morning schedule", () => {
  it("uses the Tokyo calendar date and rotates categories", () => {
    const morning = new Date("2026-12-17T00:00:00.000Z");
    expect(tokyoDateKey(morning)).toBe("2026-12-17");
    expect(categoryForTokyoDate(morning)).toBe(categoryForTokyoDate(new Date("2026-12-17T14:59:00.000Z")));
    expect(dailyIdentitySalt(morning)).toBe("tokyo:2026-12-17");
    expect(categoryForTokyoDate(new Date("2026-12-18T00:00:00.000Z"))).not.toBe(categoryForTokyoDate(morning));
  });

  it("keeps the same-day draft identity stable and distinct from the unsalt hash", () => {
    const urls = ["https://example.com/b", "https://example.com/a"];
    expect(hashBriefIdentity(urls, "tokyo:2026-12-17")).toBe(hashBriefIdentity(urls, "tokyo:2026-12-17"));
    expect(hashBriefIdentity(urls, "tokyo:2026-12-17")).not.toBe(hashBriefIdentity(urls));
  });

  it("reads a JSON object from a fenced model response", () => {
    expect(jsonObjectFromModel("```json\n{\"category\":\"01\"}\n```")).toEqual({ category: "01" });
  });

  it("skips prose and uses the first JSON object that parses", () => {
    expect(jsonObjectFromModel("Note:\n{\nnot json\n{\"category\":\"04\"}")).toEqual({ category: "04" });
  });

  it("reads a brief whose keys were left unquoted", () => {
    expect(jsonObjectFromModel("{\ncategory: \"01\",\ntheme: \"Morning markets\"\n}")).toEqual({
      category: "01",
      theme: "Morning markets",
    });
  });

  it("uses a brief nested under shape when the model echoes the instruction", () => {
    const raw = JSON.stringify({
      category: "04",
      shape: { category: "04", theme: "Morning markets", facts: [] },
    });
    expect(briefValueFromModel(raw)).toMatchObject({ theme: "Morning markets" });
  });
});
