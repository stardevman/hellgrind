import { describe, expect, it } from "vitest";
import { softLimitText } from "@/lib/text";

const p = { budget_limit_usd: 20, spent_usd: 16.26, reserved_usd: 0, settings: {} };

describe("bütçe azaldı uyarısı", () => {
  it("kalan parayı söyler; yalnızca çok adaylı modda dalganın durduğunu ekler", () => {
    expect(softLimitText(p)).toBe("Bütçe azaldı: 3,74 $ kaldı.");
    expect(softLimitText({ ...p, settings: { candidate_mode: "multi" } })).toBe("Bütçe azaldı: 3,74 $ kaldı. Yeni aday dalgası başlatılmıyor.");
    expect(softLimitText({ ...p, spent_usd: 19, reserved_usd: 3 })).not.toContain("-");
  });
});
