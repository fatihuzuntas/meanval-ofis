// M13 Telegram gelen komutların host tarafı (plan §21.4): `/durum` Şu An şablonu, `/çalıştır` yalnız
// envanterdeki proje + kullanıcının `telegram.uzaktanCalistir` ile açtığı, ofis.yaml'da `uzaktanGuvenli: true`
// işaretli ÇALIŞTIR profili. İşaretsiz/algılanan, klon/kurulum/önkoşul gereken ya da beyaz listeye
// uymayan profil yürütülmez: masaüstüne kart düşer. Yetki ve plan kuyrukta yeniden doğrulanır.
// Bu dosya OTURUMSUZ yolun kurallarıdır: prod deploy/restart/ödeme ve serbest ajan görevi bu yolun
// yetkisi değildir (sağlayıcı süreci yok). PIN oturumlu tam yetki (Kullanıcının 23 Kas 2026 kararı: serbest
// metin → GM, beyaz listesiz `/calistir`, telefondan onay kartı) telegram/yetkili.ts'tedir.
import type { OfisYaml, UzaktanIstekNedeni } from '@ofis/contracts';
import type { CalistirServisi, UzaktanDogrulama } from '../calistir/servis.js';
import { uzaktanGuvenliMi, type BaslatmaPlani, type Betikler } from '../calistir/uzaktanGuvenlik.js';
import { CalistirHatasi } from '../calistir/yonetici.js';
import type { OlayYazici } from '../olayYazici.js';
import type { SimdiServisi } from '../simdi/servis.js';
import { durumMetniOlustur } from '../telegram/durumSablonu.js';
import type { UzaktanCalistirSonucu } from '../telegram/komut.js';

/**
 * Profil komutu telefondan onaysız başlatılamaz mı. Kara liste değil beyaz liste (kusur 1):
 * yalnız ayrıştırılabilen yerel geliştirme komutu (ve gövdesi denetlenen paket betiği) geçer.
 */
export function disEylemliKomutMu(komut: string, betikler: Betikler | null = null): boolean {
  return !uzaktanGuvenliMi(komut, betikler);
}

export interface UzaktanKomutKaynagi {
  durumMetni(): string;
  calistir(projeId: string): Promise<UzaktanCalistirSonucu>;
}

/** Kart deposu (`uzaktanIstekler`) verilirse istek masaüstünde onaylanabilir kart olarak açılır. */
type UzaktanCalistirici = Pick<CalistirServisi, 'uzaktanHazirlik' | 'baslat'> & Partial<Pick<CalistirServisi, 'uzaktanIstekler'>>;

export interface UzaktanKomutlar {
  kaynak: UzaktanKomutKaynagi;
  /** Şu An ve ÇALIŞTIR servisleri kurulunca bağlanır (kurulum sırası: bildirim önce). */
  bagla(b: { simdi: Pick<SimdiServisi, 'durum'>; calistir: UzaktanCalistirici }): void;
}

/** `telegram.uzaktanCalistir` eşlemesindeki profil; prototip adları (`constructor`) eşleşme sayılmaz (Fable F7). */
function eslenenProfil(veri: OfisYaml | null, projeId: string): string | undefined {
  const eslem = veri?.telegram?.uzaktanCalistir;
  const profilId = eslem !== undefined && Object.hasOwn(eslem, projeId) ? eslem[projeId] : undefined;
  return typeof profilId === 'string' ? profilId : undefined;
}

/**
 * Uzaktan yetki (bulgu 1): proje → profil eşlemesi açık, profil ofis.yaml'da `uzaktanGuvenli: true`
 * ve komutu denetlenen komutla aynı. Algılanan (YAML'da olmayan) profil hiçbir zaman yetkili değil.
 */
function uzaktanYetkili(veri: OfisYaml | null, projeId: string, profilId: string, komut: string): boolean {
  if (veri === null || eslenenProfil(veri, projeId) !== profilId) return false;
  const projeler = veri.projeler ?? {};
  const proje = Object.hasOwn(projeler, projeId) ? projeler[projeId] : undefined;
  const p = proje?.calistir?.find((x) => x.id === profilId);
  return p?.uzaktanGuvenli === true && p.komut === komut;
}

export function uzaktanKomutlarKur(etkin: () => OfisYaml | null, yazici: Pick<OlayYazici, 'yaz'>,
  log: (s: string) => void, saat: () => number = Date.now): UzaktanKomutlar {
  let simdi: Pick<SimdiServisi, 'durum'> | null = null;
  let calistir: UzaktanCalistirici | null = null;
  // Kart sabit planı taşır: masaüstü onayı yalnız bu planı yürütür; yetki ofis.yaml eşlemesine bağlı kalır.
  const kart = (projeId: string, profilId: string, neden: UzaktanIstekNedeni, plan: BaslatmaPlani | null = null,
    betikler?: Betikler | null): UzaktanCalistirSonucu => {
    const istek = calistir?.uzaktanIstekler?.ekle({
      projeId, profilId, neden, plan, yetkiVar: () => eslenenProfil(etkin(), projeId) === profilId,
      ...(betikler === undefined ? {} : { betikler }),
    });
    try {
      yazici.yaz({
        type: 'telegram.komut', ts: saat(), komut: 'calistir', projeId, profilId, neden, durum: 'masaustu_karti',
        ...(istek === undefined ? {} : { istekId: istek.istekId }),
      });
    } catch {
      log('telegram komut kartı yazılamadı');
    }
    return 'masaustu_karti';
  };
  return {
    kaynak: {
      durumMetni: () => (simdi === null ? 'Ofis durumu henüz hazır değil.' : durumMetniOlustur(simdi.durum())),
      async calistir(projeId) {
        const veri = etkin();
        const projeler = veri?.projeler;
        if (projeler === undefined || !Object.hasOwn(projeler, projeId)) return 'bilinmeyen_proje';
        const profilId = eslenenProfil(veri, projeId);
        if (profilId === undefined) return 'uzaktan_kapali';
        if (calistir === null) return 'hata';
        const h = await calistir.uzaktanHazirlik(projeId, profilId);
        const betikler = h.betikler ?? null;
        if (h.durum === 'profil_yok') return 'uzaktan_kapali';
        if (h.durum !== 'hazir') return kart(projeId, profilId, h.durum, h.plan ?? null, betikler);
        const { profil, plan } = h;
        if (profil === undefined || plan === undefined) return kart(projeId, profilId, 'dis_eylem');
        if (profil.kaynak !== 'elle' || !uzaktanYetkili(etkin(), projeId, profilId, profil.komut)) {
          return kart(projeId, profilId, 'onay_gerekli', plan, betikler);
        }
        if (disEylemliKomutMu(profil.komut, betikler)) return kart(projeId, profilId, 'dis_eylem', plan, betikler);
        const dogrulama: UzaktanDogrulama = { plan, yetkiVar: () => uzaktanYetkili(etkin(), projeId, profilId, plan.komut) };
        try {
          await calistir.baslat(projeId, profilId, dogrulama);
        } catch (hata) {
          if (hata instanceof CalistirHatasi && hata.kod === 'zaten_calisiyor') return 'zaten_calisiyor';
          if (hata instanceof CalistirHatasi && hata.kod === 'plan_degisti') {
            // Kart kuyruk sonrası güncel planı gösterir; kullanıcı onu görüp onaylar.
            const guncel = await calistir.uzaktanHazirlik(projeId, profilId).catch(() => null);
            return kart(projeId, profilId, 'plan_degisti', guncel?.plan ?? null, guncel?.betikler ?? null);
          }
          return 'hata';
        }
        try {
          yazici.yaz({ type: 'telegram.komut', ts: saat(), komut: 'calistir', projeId, profilId, durum: 'baslatildi' });
        } catch {
          log('telegram komut olayı yazılamadı');
        }
        return 'baslatildi';
      },
    },
    bagla(b) {
      simdi = b.simdi;
      calistir = b.calistir;
    },
  };
}
