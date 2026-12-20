import { b64e, EK_TEL_ADET, EK_TEL_PARCA_BAYT, EK_TEL_PARCA_EN_COK, kimlikUret, type TelYuk } from '@ofis/mobil-protokol';
import type { GidenKayit } from './depo.js';
import { fotoSahibi, type CepAnlik, type FotoIlerlemesi } from './durum.js';
import type { GidenKutusu } from './gidenKutusu.js';

export type GonderilecekFoto = { baytlar: Uint8Array };
type FotoParcasi = { yuk: Extract<TelYuk, { tur: 'is.ek' }>; onkosul: string[] };
type EkliIsYuku = Extract<TelYuk, { tur: 'is.gonder' | 'is.yanitla' }>;
export type FotoPlani = { parcalar: FotoParcasi[]; ekler: string[]; sonParcalar: string[] };

/**
 * Parçalar fotoğraflar boyunca tek zincirdir: aynı anda tek parça yolda (yavaş hatta tampon ve nabız tıkanmaz),
 * bir parça düşerse sonrakiler gönderilmez. İş her fotoğrafın son parçasını önkoşul alır.
 */
export function fotoPlani(fotolar: readonly GonderilecekFoto[]): FotoPlani {
  if (fotolar.length > EK_TEL_ADET) throw new RangeError(`En çok ${EK_TEL_ADET} fotoğraf eklenebilir.`);
  const parcalar: FotoParcasi[] = [];
  const ekler: string[] = [];
  const sonParcalar: string[] = [];
  let onceki: string[] = [];
  for (const { baytlar } of fotolar) {
    const toplam = Math.ceil(baytlar.length / EK_TEL_PARCA_BAYT);
    if (toplam > EK_TEL_PARCA_EN_COK) throw new RangeError('Fotoğraf çok büyük.');
    if (baytlar.length < 3) throw new RangeError('Fotoğrafın baytları eksik.');
    const ekId = kimlikUret();
    let bas = 0;
    for (let sira = 0; sira < toplam; sira += 1) {
      const islemId = kimlikUret();
      // Base64 alanı en az üç ham bayt ister.
      const son = sira + 1 === toplam ? baytlar.length : Math.min(bas + EK_TEL_PARCA_BAYT, baytlar.length - 3);
      const veri = b64e(baytlar.subarray(bas, son));
      parcalar.push({ yuk: { tur: 'is.ek', islemId, ekId, sira, toplam, veri }, onkosul: onceki });
      onceki = [islemId];
      bas = son;
    }
    ekler.push(ekId);
    sonParcalar.push(...onceki);
  }
  return { parcalar, ekler, sonParcalar };
}

export function ekliIsPlani(fotolar: readonly GonderilecekFoto[] | undefined, kayitAcik: boolean): FotoPlani | undefined {
  if (fotolar === undefined || fotolar.length === 0) return undefined;
  if (kayitAcik) throw new Error('Kayıt modunda görsel ek kullanılamaz.');
  return fotoPlani(fotolar);
}

/** `sahip`: parçaların sahibi işlem (iş kartı ya da yanıt); kart ilerlemesi yalnız son fotoğraf grubunu izler. */
export function fotoOzeti(plan: FotoPlani, sahip: string): FotoIlerlemesi {
  return { adet: plan.ekler.length, parca: plan.parcalar.length, giden: 0, sahip };
}

export function fotolariKuyrugaAl(giden: GidenKutusu, plan: FotoPlani, sahip: string, yuk: EkliIsYuku): Promise<void> {
  return giden.topluEkle([
    ...plan.parcalar.map((p) => ({ yuk: p.yuk, ek: { onkosul: p.onkosul, sahip } })),
    { yuk: { ...yuk, ekler: plan.ekler }, ek: { onkosul: plan.sonParcalar } },
  ]);
}

/** Arka planda gönderilen parçaları kart ilerlemesine yansıtır. */
export function fotoIlerlemesiniOnar(a: CepAnlik, kayitlar: readonly GidenKayit[], onceki = a): CepAnlik {
  const kalanlar = new Map<string, { bekleyen: number; hata: number }>();
  for (const k of kayitlar) {
    if (k.tur !== 'is.ek' || k.sahip === undefined) continue;
    const kalan = kalanlar.get(k.sahip) ?? { bekleyen: 0, hata: 0 };
    if (k.durum === 'telefonda') kalan.bekleyen += 1;
    if (k.durum === 'reddedildi' || k.durum === 'suresi_doldu') kalan.hata += 1;
    kalanlar.set(k.sahip, kalan);
  }
  const degismeyenler = new Set(onceki.isler.map((k) => k.foto));
  let degisti = false;
  const isler = a.isler.map((k) => {
    const kalan = kalanlar.get(fotoSahibi(k));
    if (k.foto === undefined || kalan === undefined || !degismeyenler.has(k.foto)) return k;
    const giden = k.foto.hata === true ? k.foto.giden : Math.max(k.foto.giden, k.foto.parca - kalan.bekleyen - kalan.hata);
    const hata = k.foto.hata === true || kalan.hata > 0;
    if (giden === k.foto.giden && hata === (k.foto.hata === true)) return k;
    degisti = true;
    return { ...k, foto: { ...k.foto, giden, ...(hata ? { hata } : {}) } };
  });
  return degisti ? { ...a, isler } : a;
}
