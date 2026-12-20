// Mac-önce Cep sorusu (host): röle `soru.sor` gönderir; kapılar geçilirse araçsız Claude (GM hesabı, haiku)
// yanıtlar ve parçalar `soru.parca` ile akar. Parçadan önce ret/hata → röle API'ye düşer. Boş ofiste zamanlayıcı
// yok. Soru ve yanıt metni hiçbir log, DB ya da dosyaya yazılmaz; logda yalnız kod.
import { SORU_PARCA_EN_COK, type IstemciCercevesi, type RoleCercevesi, type SoruMesaji, type SoruRetNedeni } from '@ofis/mobil-protokol';
import type { KapaliNeden, SoruYanitSonucu } from '../orkestrasyon/router.js';

/** Saatlik tavan (bellek içi; güvenilmeyen röle kotayı tüketemesin). */
export const SORU_SAATLIK = 30;
const SAAT_MS = 3_600_000;

export interface MacSoruGm {
  soruKapisi?: () => KapaliNeden | null;
  soruYanitla?: (g: { istem: string; sinyal: AbortSignal; parca: (metin: string) => void }) => Promise<SoruYanitSonucu>;
}

export interface MacSoruKurulumu {
  gm: () => MacSoruGm;
  kayitModu: { readonly acik: boolean };
  gonder: (c: IstemciCercevesi) => boolean;
  saat: () => number;
  log: (satir: string) => void;
}

type SoruCercevesi = Extract<RoleCercevesi, { t: 'soru.sor' | 'soru.iptal' }>;

function kapiNedeni(k: KapaliNeden): SoruRetNedeni {
  if (k === 'limitli') return 'limitli';
  if (k === 'ofis_dur' || k === 'gunluk_tavan') return 'kota_esigi';
  return 'kapali';
}

/** Tek mesajda metnin kendisi; çok mesajda önceki konuşma etiketli satırlarla, ardından şimdiki soru. */
export function soruIstemi(mesajlar: readonly SoruMesaji[]): string {
  const son = mesajlar.at(-1)?.metin ?? '';
  if (mesajlar.length <= 1) return son;
  const once = mesajlar.slice(0, -1).map((m) => `[${m.rol === 'kullanici' ? 'Kullanıcı' : 'Asistan'}] ${m.metin}`);
  return ['Önceki konuşma:', ...once, '', 'Şimdiki soru:', son].join('\n');
}

/** Metni en çok `en` karakterlik parçalara böler (boş metin → parça yok). */
export function parcala(metin: string, en: number = SORU_PARCA_EN_COK): string[] {
  const sonuc: string[] = [];
  for (let i = 0; i < metin.length; i += en) sonuc.push(metin.slice(i, i + en));
  return sonuc;
}

export class MacSoru {
  readonly #k: MacSoruKurulumu;
  #etkin: { soruId: string; denetci: AbortController } | null = null;
  #zamanlar: number[] = [];

  constructor(k: MacSoruKurulumu) {
    this.#k = k;
  }

  cerceve(c: SoruCercevesi): void {
    if (c.t === 'soru.iptal') {
      if (this.#etkin?.soruId === c.soruId) this.#etkin.denetci.abort();
      return;
    }
    void this.#sor(c.soruId, c.mesajlar);
  }

  kapat(): void {
    this.#etkin?.denetci.abort();
  }

  #ret(soruId: string, neden: SoruRetNedeni): void {
    this.#k.log(`mobil soru: ret (${neden})`);
    this.#k.gonder({ t: 'soru.ret', soruId, neden });
  }

  #kapi(): SoruRetNedeni | null {
    if (this.#etkin !== null) return 'mesgul';
    const simdi = this.#k.saat();
    this.#zamanlar = this.#zamanlar.filter((z) => simdi - z < SAAT_MS);
    if (this.#zamanlar.length >= SORU_SAATLIK) return 'mesgul';
    if (this.#k.kayitModu.acik) return 'kapali';
    const gm = this.#k.gm();
    if (gm.soruKapisi === undefined || gm.soruYanitla === undefined) return 'kapali';
    const k = gm.soruKapisi();
    return k === null ? null : kapiNedeni(k);
  }

  async #sor(soruId: string, mesajlar: readonly SoruMesaji[]): Promise<void> {
    const red = this.#kapi();
    // Metot GM nesnesi üzerinden çağrılır (bağlamdan koparılırsa GmRouter'da `this` kaybolur).
    const gm = this.#k.gm();
    if (red !== null || gm.soruYanitla === undefined) return this.#ret(soruId, red ?? 'kapali');
    const denetci = new AbortController();
    const etkin = { soruId, denetci };
    this.#etkin = etkin;
    this.#zamanlar.push(this.#k.saat());
    let parcaVar = false;
    // gonder()=false: röle bağlantısı koptu; koşu durdurulur.
    const gonder = (c: IstemciCercevesi): void => {
      if (!denetci.signal.aborted && !this.#k.gonder(c)) denetci.abort();
    };
    try {
      gonder({ t: 'soru.kabul', soruId });
      if (denetci.signal.aborted) return this.#k.log('mobil soru: iptal');
      const s = await gm.soruYanitla({
        istem: soruIstemi(mesajlar), sinyal: denetci.signal,
        parca: (metin) => {
          for (const p of parcala(metin)) {
            parcaVar = true;
            gonder({ t: 'soru.parca', soruId, metin: p });
          }
        },
      });
      if (denetci.signal.aborted) return this.#k.log('mobil soru: iptal');
      if (s.durum === 'tamam' && parcaVar) {
        gonder({ t: 'soru.bitti', soruId, girdi: s.girdi, cikti: s.cikti });
        return this.#k.log('mobil soru: bitti');
      }
      this.#ret(soruId, s.durum === 'limitli' ? 'limitli' : 'hata');
    } catch {
      if (!denetci.signal.aborted) this.#ret(soruId, 'hata');
    } finally {
      if (this.#etkin === etkin) this.#etkin = null;
    }
  }
}
