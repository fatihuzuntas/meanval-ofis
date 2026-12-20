// Soru servisi (mobil-uygulama §10): kimlik doğrulamayı sunucu yapar; buraya doğrulanmış gövde gelir.
// Soru metni ve yanıt diske/loga YAZILMAZ; yalnız token sayıları bütçeye işlenir.
import type { ServerResponse } from 'node:http';
import type { SoruIstegi } from '@ofis/mobil-protokol';
import { guvenlikBasliklari, RoleHatasi } from '../http/yanit.js';
import { SoruIptalHatasi, SoruModelHatasi, type SoruIstemcisi } from './istemci.js';
import type { SoruSaglayici } from '../ayar.js';
import type { ButceDurumu, SoruButcesi } from './butce.js';
import { SISTEM_ISTEMI } from './istem.js';
import { sseBaslat } from './sse.js';

export type SoruAyari = { model: string; ciktiTavani: number; saglayici: SoruSaglayici };

/** Mesaj başına rol/biçim token'ları için cömert pay. */
const MESAJ_EK_TOKEN = 16;
const SISTEM_ISTEMI_BAYT = Buffer.byteLength(SISTEM_ISTEMI, 'utf8');
/** HTTP durumlu ret ve hız sınırı istek işlenmeden döner; akış ortası hatada durum kodu yoktur. */
const ISLENMEDEN_RET = /^(?:hiz_siniri|api_\d+)$/;

export type SoruSonucKodu = 'bitti' | 'ret' | 'model_hatasi' | 'kopuk';

export class SoruServisi {
  readonly #istemci: SoruIstemcisi | null;
  readonly #butce: SoruButcesi;
  readonly #ayar: SoruAyari;

  constructor(istemci: SoruIstemcisi | null, butce: SoruButcesi, ayar: SoruAyari) {
    this.#istemci = istemci;
    this.#butce = butce;
    this.#ayar = ayar;
  }

  get etkin(): boolean {
    return this.#istemci !== null;
  }

  butceDurumu(simdi: number): ButceDurumu & { etkin: boolean } {
    return { etkin: this.etkin, ...this.#butce.durum(simdi) };
  }

  /**
   * İstek için üst sınır token tahmini: sistem istemi ve mesajların UTF-8 bayt sayısı (BPE token'ı en az
   * bir bayt kapsar) + mesaj başı ek + çıktı tavanı. Gerçek kullanım bunu aşamaz; tavan önceden korunur.
   */
  tahmin(istek: SoruIstegi): number {
    const bayt = istek.mesajlar.reduce((t, m) => t + Buffer.byteLength(m.metin, 'utf8'), SISTEM_ISTEMI_BAYT);
    return bayt + (istek.mesajlar.length + 1) * MESAJ_EK_TOKEN + this.#ayar.ciktiTavani;
  }

  /**
   * Bütçeyi ayırır (hata HTTP olarak döner), sonra SSE akışını açar. `simdi` çağrıldığı an.
   * Dönen kod yalnız log içindir (içerik yok).
   */
  async yanitla(istek: SoruIstegi, res: ServerResponse, saat: () => number): Promise<SoruSonucKodu> {
    if (this.#istemci === null) throw new RoleHatasi('soru_kapali');
    const tahmin = this.tahmin(istek);
    const ayirma = this.#butce.ayir(tahmin, saat());
    guvenlikBasliklari(res);
    const sse = sseBaslat(res);
    sse.olay('kaynak', { kaynak: this.#ayar.saglayici });
    // Hata yolunda kısmi kullanım için yalnız akan bayt sayısı tutulur; içerik saklanmaz.
    let akanBayt = 0;
    try {
      const sonuc = await this.#istemci.akis({
        model: this.#ayar.model,
        maxTokens: this.#ayar.ciktiTavani,
        sistem: SISTEM_ISTEMI,
        mesajlar: istek.mesajlar.map((m) => ({ rol: m.rol === 'kullanici' ? 'user' : 'assistant', metin: m.metin })),
        sinyal: sse.sinyal,
        parca: (metin) => {
          if (metin.length > 0) akanBayt += Buffer.byteLength(metin, 'utf8');
          sse.olay('parca', { metin });
        },
      });
      if (sse.kopuk()) {
        this.#butce.kesinlestir(ayirma, null);
        return 'kopuk';
      }
      this.#butce.kesinlestir(ayirma, sonuc.girdi + sonuc.cikti);
      if (sonuc.durdurma === 'refusal') {
        sse.olay('hata', { kod: 'soru_ret' });
        return 'ret';
      }
      const d = this.#butce.durum(saat());
      sse.olay('bitti', { girdi: sonuc.girdi, cikti: sonuc.cikti, kalan: d.kalan, yenilenme: d.yenilenme });
      return 'bitti';
    } catch (h) {
      if (h instanceof SoruIptalHatasi || sse.kopuk()) {
        // İstemci koptu: ayrılan kullanılmış sayılır.
        this.#butce.kesinlestir(ayirma, null);
        return 'kopuk';
      }
      // Model hatası: istek işlenmeden reddedildiyse kullanım yok; aksi halde girdi işlenmiş olabilir,
      // girdi tahmini + akan bayt işlenir, ayırmayla sınırlı.
      const islenmedi = akanBayt === 0 && h instanceof SoruModelHatasi && ISLENMEDEN_RET.test(h.message);
      const girdiTahmini = tahmin - this.#ayar.ciktiTavani;
      this.#butce.kesinlestir(ayirma, islenmedi ? 0 : Math.min(ayirma.miktar, girdiTahmini + akanBayt));
      sse.olay('hata', { kod: 'soru_model_hatasi' });
      return 'model_hatasi';
    } finally {
      sse.bitir();
    }
  }

  kapat(): void {
    this.#butce.kapat();
  }
}
