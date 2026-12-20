import { tarayiciAraciMi, tarayiciKisaAd, type KosuTanimi } from '@ofis/contracts';
import type { ClaudeKalkan } from '../adapters/claude/onay.js';
import type { KosuKancalari } from '../orkestrasyon/kosu.js';
import { agyAskKurallari, claudeAskKurallari, mcpTamDenetlenir, type KalkanAyari } from './desenler.js';
import { degerlendir, type KalkanKarari } from './karar.js';
import { ofisKurallari } from './kurallar.js';
import type { KalkanServisi } from './servis.js';
import { TarayiciBaglami } from './tarayiciBaglam.js';
import { tarayiciGezinmeleri, tarayiciKarari, type TarayiciKosuAyari } from './tarayiciKarar.js';
import { gercekYolKapsamDisi, ofisKartiYazimi } from './yollar.js';

const KLASOR_DISI: KalkanKarari = {
  tur: 'silme.kalici', ozet: 'Çalışma klasörü dışında yazma veya silme', izinVerilemez: true,
};
const KART_YAZIMI: KalkanKarari = {
  tur: 'silme.kalici', ozet: 'Çalışan talimatı ve kurum kartı salt okunur', izinVerilemez: true,
};

export interface KalkanKancalari extends KosuKancalari {
  claudeKalkan: ClaudeKalkan;
  agyAskKurallari(t: KosuTanimi): readonly string[];
  agyKomutReddi(t: KosuTanimi, komut: string): void;
  /** Tarayıcı aracı sonucunu koşunun sekme bağlamına işler; bilinmeyen koşuda sessiz. */
  tarayiciSonucu(t: KosuTanimi, ad: string, girdi: Record<string, unknown> | undefined, metin: string, hata: boolean): void;
}

const TARAYICI_KAPSAM_DISI: KalkanKarari = {
  tur: 'tarayici', ozet: 'Tarayıcı yalnız kalkanlı tam erişimli koşuda açılır', izinVerilemez: true,
};

const tarayiciKapsamli = (t: KosuTanimi) => t.kalkan && t.erisim === 'tam';

/**
 * ofisKoku: ofis.yaml dizini; altındaki calisanlar/<id>/CLAUDE.md ve kurumlar/<id>/BILGI.md yazılamaz.
 * tarayiciAyari: koşunun tarayıcı ayarı (sabit profil ile güncel onaylı YAML'ın sıkısı); her kararda yeniden
 * okunur, böylece sıkılaştırma süren koşuya da işler. Yoksa tarayıcı araçları reddedilir.
 */
export function kalkanKancalariKur(
  servis: KalkanServisi, etkinAyar: () => KalkanAyari = () => ({}), ofisKoku?: string,
  tarayiciAyari?: (t: KosuTanimi) => TarayiciKosuAyari | undefined,
): KalkanKancalari {
  const sabitAyar = new Map<string, KalkanAyari>();
  const tarayicilar = new Map<string, TarayiciBaglami>();
  const ayar = (t: KosuTanimi) => sabitAyar.get(t.runId) ?? etkinAyar();
  const tarayiciDegerlendir = (arac: Parameters<typeof degerlendir>[0], t: KosuTanimi) => {
    const baglam = tarayicilar.get(t.runId);
    if (!baglam) return tarayiciKarari(arac, undefined, new TarayiciBaglami(), t);
    const karar = tarayiciKarari(arac, tarayiciAyari?.(t), baglam, t);
    // Serbest gezinme gerçek bağlama işlenir (PreToolUse ve canUseTool'da iki kez: idempotent).
    if (karar === undefined) for (const g of tarayiciGezinmeleri(arac)) baglam.gezinmeUygula(g.tabId, g.url);
    return karar;
  };
  return {
    ekTalimat: t => ofisKurallari(t, tarayiciKapsamli(t) ? tarayiciAyari?.(t) : undefined),
    once: async t => {
      servis.oneriler.kosuBasladi(t.runId, t.cwd);
      if (t.kalkan && t.erisim !== 'aracsiz') sabitAyar.set(t.runId, structuredClone(etkinAyar()));
      if (tarayiciKapsamli(t)) tarayicilar.set(t.runId, new TarayiciBaglami());
      return undefined;
    },
    sonra: async (t, s) => {
      sabitAyar.delete(t.runId);
      tarayicilar.delete(t.runId);
      servis.oneriler.kosuBitti(t.runId);
      await servis.kosuBitti(t, s);
    },
    claudeKalkan: {
      askKurallari: t => claudeAskKurallari(ayar(t)),
      mcpDenetler: (t, sunucu) => mcpTamDenetlenir(ayar(t), sunucu),
      degerlendir: (arac, t) => {
        // Tarayıcı araçları yalnız tarayıcı kararıyla; genel kural ve `kalkan.cikar` muafiyeti uygulanmaz.
        if (tarayiciAraciMi(arac.ad)) return tarayiciKapsamli(t) ? tarayiciDegerlendir(arac, t) : TARAYICI_KAPSAM_DISI;
        const karar = degerlendir(arac, t, ayar(t));
        if (!t.kalkan || t.erisim === 'aracsiz') return karar;
        if (ofisKoku !== undefined && ofisKartiYazimi(arac, t.cwd, ofisKoku)) return KART_YAZIMI;
        if (karar?.izinVerilemez) return karar;
        return gercekYolKapsamDisi(arac, t) ? KLASOR_DISI : karar;
      },
      onayAc: (t, id, karar, arac, coz) => servis.claudeOnayAc(t, id, karar, arac.girdi.command, coz),
      onayKapat: (_t, id) => servis.claudeOnayKapat(id),
      ret: (t, karar, arac) => servis.ret(t, karar, arac.girdi.command),
    },
    agyAskKurallari: t => agyAskKurallari(ayar(t)),
    agyKomutReddi: (t, komut) => {
      const karar = degerlendir({ ad: 'Bash', girdi: { command: komut } }, t, ayar(t));
      if (karar) servis.ret(t, karar, komut);
    },
    tarayiciSonucu: (t, ad, girdi, metin, hata) => {
      try {
        tarayicilar.get(t.runId)?.sonucIsle(tarayiciKisaAd(ad), girdi ?? {}, metin, hata);
      } catch {
        // Bozuk sonuç bağlamı değiştirmez.
      }
    },
  };
}
