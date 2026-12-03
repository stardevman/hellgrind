/* Çeviri simgesi: önce saklanan çeviri; Claude yalnızca film kayıtlıysa ve metin çevrilmemişse çağrılır. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { tidy, translateView } from "@/lib/translation";

const src = { projectId: "p1", texts: ["Sincap  yürür .", "Sincap durur."], names: ["Sincap"], lang: "tr" as const };
const post = (...answers: unknown[]) => {
  const spy = vi.spyOn(api, "post");
  for (const a of answers) spy.mockResolvedValueOnce(a);
  return spy;
};
afterEach(() => vi.restoreAllMocks());

describe("translation view", () => {
  it("normalizes text like the backend's shot description", () => {
    expect(tidy(" Sincap  yürür .\nDurur ! ")).toBe("Sincap yürür. Durur!");
  });

  it("shows a stored translation without calling Claude", async () => {
    const spy = post({ items: [{ state: "done", english: "It walks." }, { state: "missing", english: null }], unavailable: null });
    expect(await translateView("Sincap yürür.", src)).toEqual({ kind: "text", english: "It walks." });
    expect(spy.mock.calls.map((c) => c[0])).toEqual(["/translations/lookup"]);
  });

  it("asks for the whole script when the paragraph is missing", async () => {
    const missing = { items: [{ state: "missing", english: null }, { state: "missing", english: null }], unavailable: null };
    const spy = post(missing, { items: [{ state: "done", english: "A" }, { state: "done", english: "B" }], unavailable: null });
    expect(await translateView("Sincap durur.", src)).toEqual({ kind: "text", english: "B" });
    expect(spy.mock.calls[1]).toEqual(["/projects/p1/translations", { texts: ["Sincap yürür.", "Sincap durur."], names: ["Sincap"], lang: "tr" }]);
  });

  it("never calls Claude for an unsaved film, in free mode or for English text", async () => {
    const one = (state: string, unavailable: string | null = null) => ({ items: [{ state, english: null }, { state, english: null }], unavailable });
    const spy = post(one("missing"), one("missing", "ücretsiz mod"), one("english"));
    expect(await translateView("Sincap yürür.", { ...src, projectId: null })).toEqual({ kind: "unsaved" });
    expect(await translateView("Sincap yürür.", src)).toEqual({ kind: "unavailable", reason: "ücretsiz mod" });
    expect(await translateView("Sincap yürür.", src)).toEqual({ kind: "english" });
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
