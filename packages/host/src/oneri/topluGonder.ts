// Toplu "fatura gerekmez" kartının sıralı yürütücüsü. Her alacak ayrı POST'tur; anahtar `<kart anahtarı>:<sıra>`
// olduğundan aynı kalem yeniden sorulunca Showcase ilk sonucu döner (yinelenen yazım yok). Her çağrıdan sonra
// ilerleme `sonuc_json`'a kalıcı yazılır. Kesin ret kalemi `ret:<kod>` olur, döngü sürer; belirsiz yanıt (ağ, 5xx,
// 429) ya da hedef/yapılandırma değişimi döngüyü durdurur, kart `uygulaniyor` + `bekleyen_makbuz` kalır ve
// `makbuzAl` ilk bitmemiş kalemden aynı anahtarlarla sürer. Yeni kalem gönderilmeden önce hâlâ uygun mu bakılır
// (ör. arada "fatura gerekli" işaretlendi): uygun değilse `atlandi` olur. Belirsiz kalan kalemin makbuzu uygunluktan
// bağımsız aynı anahtarla sorulur. Hata kaydı yalnız kod taşır.
import { z } from 'zod';
import type { Db } from '../db.js';
import type { HazirIstek, OneriDefteri } from './istekler.js';

export type TopluIstek = Extract<HazirIstek, { tur: 'fatura_toplu_muaf' }>;

export interface TopluBaglam {
  db: Db;
  defter: OneriDefteri;
  saat: () => number;
}

const Kayit = z.object({ id: z.string(), revision: z.int() });
const Ilerleme = z.object({
  ilerleme: z.record(z.string(), z.string()).optional(), payments: z.array(Kayit).optional(),
  /** Belirsiz yanıtta duran kalem: makbuzu uygunluktan bağımsız sorulur. */
  beklenen: z.string().optional(),
});
const PaymentMakbuzu = z.object({ result: z.object({ payment: Kayit }) });

/** Kalem anahtarı: kart anahtarı + üç haneli sıra (Showcase `mutation_key` deseniyle uyumlu). */
export const kalemAnahtari = (mutationKey: string, sira: number): string => `${mutationKey}:${String(sira + 1).padStart(3, '0')}`;

function ilerlemeOku(json: string | null): z.infer<typeof Ilerleme> {
  try {
    return Ilerleme.safeParse(JSON.parse(json ?? 'null')).data ?? {};
  } catch {
    return {};
  }
}

/** Döner: true kart bitti (`uygulandi`), false durdu (makbuz bekliyor). */
export async function topluGonder(
  b: TopluBaglam, id: number, istek: TopluIstek, mutationKey: string, gecerliMi: () => boolean, uygunMu: (odemeId: string) => boolean,
): Promise<boolean> {
  const satir = (): { sonuc_json: string | null; mutation_key: string | null } | undefined =>
    b.db.get('SELECT sonuc_json, mutation_key FROM musteri_oneri WHERE id = ?', id);
  const onceki = ilerlemeOku(satir()?.sonuc_json ?? null);
  const ilerleme = { ...onceki.ilerleme };
  const payments = [...(onceki.payments ?? [])];
  const yaz = (ek: Record<string, unknown>): void => {
    b.db.run(`UPDATE musteri_oneri SET sonuc_json = ?, guncelleme_at = ? WHERE id = ? AND mutation_key = ? AND durum = 'uygulaniyor'`,
      JSON.stringify({ istek, ilerleme, payments, ...ek }), b.saat(), id, mutationKey);
  };
  for (const [i, k] of istek.kalemler.entries()) {
    if (ilerleme[k.odemeId] !== undefined) continue;
    if (satir()?.mutation_key !== mutationKey) return false;
    if (k.odemeId !== onceki.beklenen && !uygunMu(k.odemeId)) {
      ilerleme[k.odemeId] = 'atlandi:uygun_degil';
      yaz({});
      continue;
    }
    const gonderilecek = gecerliMi();
    const yanit = !gonderilecek ? { ok: false as const, kod: 'onizleme_bayat', belirsiz: true, erisimYok: false }
      : await b.defter.faturaMuaf?.(k.odemeId, { mutation_key: kalemAnahtari(mutationKey, i), expected_revision: k.expected_revision,
        ...istek.govde }, gecerliMi) ?? { ok: false as const, kod: 'crm_erisim_yok', belirsiz: false, erisimYok: true };
    if (yanit.ok) {
      ilerleme[k.odemeId] = 'tamam';
      const m = PaymentMakbuzu.safeParse(yanit.veri);
      if (m.success) payments.push(m.data.result.payment);
      yaz({});
      continue;
    }
    const h = yanit.httpDurum;
    const kesinRet = !yanit.belirsiz && h !== undefined && h >= 400 && h < 500 && ![401, 403, 429].includes(h);
    if (!kesinRet) {
      // Yalnız gerçekten gönderilmiş kalemin makbuzu uygunluktan bağımsız sorulur.
      yaz({ hata: { kod: yanit.kod, ...(h === undefined ? {} : { httpDurum: h }) }, ...(gonderilecek ? { beklenen: k.odemeId } : {}) });
      return false;
    }
    ilerleme[k.odemeId] = `ret:${yanit.kod}`.slice(0, 80);
    yaz({});
  }
  const degerler = Object.values(ilerleme);
  const ozet = { tamam: degerler.filter((d) => d === 'tamam').length, ret: degerler.filter((d) => d !== 'tamam').length };
  const simdi = b.saat();
  b.db.run(`UPDATE musteri_oneri SET durum = 'uygulandi', bekleyen_makbuz = 0, sonuc_json = ?, guncelleme_at = ?, karar_at = ?
    WHERE id = ? AND mutation_key = ? AND durum = 'uygulaniyor'`,
  JSON.stringify({ istek, ilerleme, makbuz: { result: { payments } }, ozet }), simdi, simdi, id, mutationKey);
  return true;
}
