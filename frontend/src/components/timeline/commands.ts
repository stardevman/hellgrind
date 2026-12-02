/* Kurgu ekranının sunucu değişiklikleri, geri alınabilir komutlar olarak: değiştirme (önceki/sonraki değer), kopyalama
   (sil / geri getir), silme (geri getir / sil), çekimin kurgu ayarı ve çekim sırası. Her biri önce sunucuyu değiştirir,
   sonra geçmişe eklenecek komutu döndürür. */
import { api } from "@/lib/api";
import type { ClipRef } from "@/lib/edit";
import type { Command } from "@/lib/history";
import type { Overlay } from "@/lib/timeline";
import type { ShotEdit, TimelineTrack } from "@/lib/types";

type Body = Record<string, unknown>;

export async function patchClip(label: string, ref: ClipRef, before: Body, after: Body): Promise<Command> {
  const put = (body: Body) => (ref.kind === "overlay"
    ? api.patch(`/timeline-overlays/${ref.id}`, body) : api.patch(`/timeline-tracks/${ref.id}`, body));
  await put(after);
  return { label, undo: () => put(before), redo: () => put(after) };
}

/** Kopya (çoğaltma, yapıştırma, bölmenin ikinci parçası): yeni klibin kimliğiyle sil / geri getir. */
export async function copyClip(label: string, ref: ClipRef, body: Body): Promise<{ cmd: Command; id: string }> {
  const id = ref.kind === "overlay"
    ? (await api.post<{ overlay: Overlay }>(`/timeline-overlays/${ref.id}/duplicate`, body)).overlay.id
    : (await api.post<{ track: TimelineTrack }>(`/timeline-tracks/${ref.id}/duplicate`, body)).track.id;
  return { id, cmd: created(label, { kind: ref.kind, id }) };
}

/** Yeni eklenen klibin komutu: geri almak siler, yinelemek geri getirir. */
export function created(label: string, ref: ClipRef): Command {
  const del = () => (ref.kind === "overlay" ? api.del(`/timeline-overlays/${ref.id}`) : api.del(`/timeline-tracks/${ref.id}`));
  const restore = () => (ref.kind === "overlay"
    ? api.post(`/timeline-overlays/${ref.id}/restore`) : api.post(`/timeline-tracks/${ref.id}/restore`));
  return { label, undo: del, redo: restore };
}

export async function deleteClip(label: string, ref: ClipRef): Promise<Command> {
  const c = created(label, ref);
  await c.undo();
  return { label, undo: c.redo, redo: c.undo };
}

/** Çekimin kurgu ayarı (geçiş, kırpma, hız, ses). before/after yalnızca değişen alanlar. */
export async function patchShot(label: string, sceneId: string, before: Partial<ShotEdit>, after: Partial<ShotEdit>): Promise<Command> {
  const put = (body: Partial<ShotEdit>) => api.patch(`/scenes/${sceneId}/edit`, body);
  await put(after);
  return { label, undo: () => put(before), redo: () => put(after) };
}

/** Çekimlerin sırası: geri almak eski sırayı ve sürüklenen çekimin eski sekansını aynen geri yazar. */
export async function reorder(label: string, projectId: string, before: string[], after: string[], moved: string,
                              movedSeq: string | null): Promise<Command> {
  const put = () => api.post(`/projects/${projectId}/order`, { scene_ids: after, moved });
  const back = () => api.post(`/projects/${projectId}/order`, { scene_ids: before, ...(movedSeq ? { sequences: { [moved]: movedSeq } } : {}) });
  await put();
  return { label, undo: back, redo: put };
}

/** Çekimi filmden çıkarma / geri alma. */
export async function cutShot(label: string, sceneId: string, included: boolean): Promise<Command> {
  const put = (on: boolean) => api.post(`/scenes/${sceneId}/cut`, { included: on });
  await put(included);
  return { label, undo: () => put(!included), redo: () => put(included) };
}
