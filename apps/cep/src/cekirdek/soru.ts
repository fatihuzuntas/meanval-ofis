// Soru-cevap: `POST /v1/soru` (imzalı) SSE akışı, kaynak (Mac/Gemini/Claude API), iptal, 'ÖNERİLEN İŞ:' ve günlük bütçe.
import {
  onerilenIsAyir,
  ROLE_YOLLARI,
  SoruBittiVerisiSemasi,
  SoruButceYanitiSemasi,
  SoruHataVerisiSemasi,
  SoruIstegiSemasi,
  SoruKaynakSemasi,
  SoruKaynakVerisiSemasi,
  SoruParcaVerisiSemasi,
  type SoruKaynak,
} from '@ofis/mobil-protokol';
import { z } from 'zod';
import { roleHatasiMi, type RoleHttp } from './roleIstemci.js';

export type SseOlayi = { olay: string; veri: string };

/** text/event-stream ayrıştırıcı: parçalı akışta satır ve olay sınırlarını korur. */
export async function* sseAyristir(akis: ReadableStream<Uint8Array>): AsyncGenerator<SseOlayi> {
  const okuyucu = akis.getReader();
  const cozucu = new TextDecoder();
  let tampon = '';
  let olay = 'message';
  let veri: string[] = [];
  const satirIsle = function* (satir: string): Generator<SseOlayi> {
    if (satir === '') {
      if (veri.length > 0) yield { olay, veri: veri.join('\n') };
      olay = 'message';
      veri = [];
      return;
    }
    if (satir.startsWith(':')) return;
    const iki = satir.indexOf(':');
    const alan = iki < 0 ? satir : satir.slice(0, iki);
    let deger = iki < 0 ? '' : satir.slice(iki + 1);
    if (deger.startsWith(' ')) deger = deger.slice(1);
    if (alan === 'event') olay = deger;
    else if (alan === 'data') veri.push(deger);
  };
  try {
    for (;;) {
      const { value, done } = await okuyucu.read();
      tampon += done ? cozucu.decode() : cozucu.decode(value, { stream: true });
      let i: number;
      while ((i = tampon.search(/\r\n|\r|\n/)) >= 0) {
        const satir = tampon.slice(0, i);
        tampon = tampon.slice(tampon[i] === '\r' && tampon[i + 1] === '\n' ? i + 2 : i + 1);
        yield* satirIsle(satir);
      }
      if (done) {
        if (tampon !== '') yield* satirIsle(tampon);
        yield* satirIsle('');
        return;
      }
    }
  } finally {
    okuyucu.releaseLock();
  }
}

export type SoruMesaji = { rol: 'kullanici' | 'asistan'; metin: string };
export type SoruBitti = z.infer<typeof SoruBittiVerisiSemasi>;
export type SoruButcesi = z.infer<typeof SoruButceYanitiSemasi>;

export type SoruSonucu = {
  metin: string;
  govde: string;
  onerilenIs: string | null;
  bitti: SoruBitti | null;
  hataKodu: string | null;
  /** Yanıtı kim üretti (eski röle `kaynak` olayı göndermez: null). */
  kaynak: SoruKaynak | null;
};

/** Yanıt altındaki küçük kaynak etiketi. */
export function kaynakEtiketi(k: SoruKaynak): string {
  if (k === 'mac') return 'Mac · Claude';
  return k === 'gemini' ? 'Gemini' : 'Claude API';
}

function jsonOku<T>(veri: string, sema: z.ZodType<T>): T | null {
  try {
    const s = sema.safeParse(JSON.parse(veri));
    return s.success ? s.data : null;
  } catch {
    return null;
  }
}

/** Soru gönderir; parçalar geldikçe `parca` çağrılır. HTTP hatası (tavan vb.) `hataKodu` ile döner. */
export async function soruSor(
  http: RoleHttp,
  mesajlar: readonly SoruMesaji[],
  s: { parca?: (birikmis: string) => void; signal?: AbortSignal; kaynak?: ((k: SoruKaynak) => void) | undefined } = {},
): Promise<SoruSonucu> {
  const istek = SoruIstegiSemasi.safeParse({ mesajlar });
  if (!istek.success) return { metin: '', govde: '', onerilenIs: null, bitti: null, hataKodu: 'gecersiz_istek', kaynak: null };
  let metin = '';
  let kaynak: SoruKaynak | null = null;
  let bitti: SoruBitti | null = null;
  let hataKodu: string | null = null;
  try {
    const yanit = await http.istek('POST', ROLE_YOLLARI.soru, {
      govde: istek.data,
      ...(s.signal === undefined ? {} : { signal: s.signal }),
    });
    if (yanit.body === null) throw new Error('gövde yok');
    for await (const o of sseAyristir(yanit.body)) {
      if (o.olay === 'kaynak') {
        kaynak = jsonOku(o.veri, SoruKaynakVerisiSemasi)?.kaynak ?? null;
        if (kaynak !== null) s.kaynak?.(kaynak);
      } else if (o.olay === 'parca') {
        const p = jsonOku(o.veri, SoruParcaVerisiSemasi);
        if (p === null) continue;
        metin += p.metin;
        s.parca?.(metin);
      } else if (o.olay === 'bitti') {
        bitti = jsonOku(o.veri, SoruBittiVerisiSemasi);
      } else if (o.olay === 'hata') {
        hataKodu = jsonOku(o.veri, SoruHataVerisiSemasi)?.kod ?? 'ic_hata';
      }
    }
  } catch (h) {
    if (h instanceof DOMException && h.name === 'AbortError') hataKodu = 'iptal';
    else hataKodu = roleHatasiMi(h) ? h.kod : 'ag_hatasi';
  }
  const ayrik = onerilenIsAyir(metin);
  return { metin, govde: ayrik.govde, onerilenIs: ayrik.onerilenIs, bitti, hataKodu, kaynak };
}

export function butceAl(http: RoleHttp): Promise<SoruButcesi> {
  return http.json('GET', ROLE_YOLLARI.soruButce, SoruButceYanitiSemasi);
}

/** Yenilenme anı Europe/Istanbul saatiyle. */
export function istanbulSaati(ms: number): string {
  return new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' }).format(ms);
}

/** Kullanıcıya gösterilecek hata metni. */
export function soruHataMetni(kod: string, butce: SoruButcesi | null): string {
  const yenilenme = butce === null ? '' : ` Yenilenme: ${istanbulSaati(butce.yenilenme)} (İstanbul).`;
  switch (kod) {
    case 'soru_tavan':
      return `Günlük soru bütçesi doldu.${yenilenme}`;
    case 'soru_saatlik':
      return 'Saatlik soru sınırı doldu. Biraz sonra yeniden dene.';
    case 'soru_kapali':
      return 'Soru-cevap rölede kapalı (API anahtarı tanımlı değil).';
    case 'soru_ret':
      return 'Model bu soruyu yanıtlamadı.';
    case 'soru_model_hatasi':
      return 'Modele ulaşılamadı. Biraz sonra yeniden dene.';
    case 'iptal':
      return 'Yanıt durduruldu.';
    case 'ag_hatasi':
      return 'Röleye ulaşılamadı.';
    case 'cihaz_iptal':
      return 'Bu cihazın erişimi iptal edildi.';
    default:
      return `Soru gönderilemedi (${kod}).`;
  }
}

/** Telefonda saklanan sohbet geçmişi (şifreli önbellek 'soru'); en çok 40 mesaj. */
export const SORU_GECMISI_EN_COK = 40;
export const SoruKaydiSemasi = z.object({
  rol: z.enum(['kullanici', 'asistan']),
  metin: z.string(),
  onerilenIs: z.string().nullable().optional(),
  hataKodu: z.string().nullable().optional(),
  kaynak: SoruKaynakSemasi.nullable().optional(),
});
export type SoruKaydi = z.infer<typeof SoruKaydiSemasi>;
export const SoruGecmisiSemasi = z.array(SoruKaydiSemasi).max(SORU_GECMISI_EN_COK);

/** Röleye gidecek mesajlar: hatasız, boş olmayan son 20 mesaj; ilk mesaj kullanıcınınki olur. */
export function soruMesajlari(gecmis: readonly SoruKaydi[]): SoruMesaji[] {
  const temiz = gecmis
    .filter((m) => (m.hataKodu ?? null) === null && m.metin.trim() !== '')
    .map((m) => ({ rol: m.rol, metin: m.metin.slice(0, 8000) }));
  let son = temiz.slice(-20);
  while (son.length > 0 && son[0]?.rol !== 'kullanici') son = son.slice(1);
  while (son.reduce((t, m) => t + m.metin.length, 0) > 40_000 && son.length > 1) son = son.slice(2);
  return son;
}
