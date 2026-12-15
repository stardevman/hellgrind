import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { atText, reviewAsk, reviewMark } from "@/lib/review";
import { eventText } from "@/lib/text";
import type { ClaudeReview } from "@/lib/types";

const done = (x: Partial<ClaudeReview> = {}): ClaudeReview => ({
  id: "r", status: "done", verdict: "bad", summary: "Sincap tilkiye dönüşüyor.", findings: [], suggestion: null, usd: 0.05,
  error: null, outdated: false, ...x,
});
const on = { reason: null, clipUsd: 0.048 };

describe("klip yorumu", () => {
  it("küçük resimde yalnızca bitmiş ya da süren yorumun işareti olur", () => {
    expect(reviewMark(done())).toEqual({ tone: "bad", title: "Sorunlu: Sincap tilkiye dönüşüyor." });
    expect(reviewMark(done({ verdict: "good" }))?.tone).toBe("ok");
    expect(reviewMark(done({ status: "running", verdict: null }))?.tone).toBe("work");
    expect(reviewMark(done({ status: "failed" }))).toBeNull();
    expect(reviewMark(null)).toBeNull();
  });

  it("düğme yorumu olmayan, eskiyen ya da yarıda kalan klipte çıkar ve fiyatı yazar", () => {
    expect(reviewAsk(null, on)).toBe("Kontrol ettir (~0,05 $)");
    expect(reviewAsk(done({ outdated: true }), on)).toBe("Yeniden kontrol ettir (~0,05 $)");
    expect(reviewAsk(done({ status: "skipped" }), on)).toContain("Yeniden");
    expect(reviewAsk(done(), on)).toBeNull();
    expect(reviewAsk(done({ status: "running" }), on)).toBeNull();
    expect(reviewAsk(null, { ...on, reason: "Ücretsiz modda klip yorumu yapılmaz." })).toBeNull();
  });

  it("saniye Türkçe yazılır ve olay akışında çekimin kodu görünür", () => {
    expect([atText(12.84), atText(3)]).toEqual(["12,8 sn", "3 sn"]);
    const e = eventText({ ts: 0, kind: "clip_reviewed", scene_id: "a", verdict: "bad", summary: "Sincap değişiyor." } as never, { a: "S009_SH01" });
    expect(e.t).toContain("S009_SH01"); expect(e.t).toContain("klip yorumu: Sincap değişiyor."); expect(e.c).toBe("bad");
  });

  it("panelin hiçbir yazısında model adı geçmez (yönetmen kararı)", () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.isDirectory() ? walk(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []);
    const bare = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "").replace(/ClaudeReview/g, "");
    expect(walk(join(__dirname, "../src")).filter((f) => bare(readFileSync(f, "utf8")).includes("Claude"))).toEqual([]);
  });
});
