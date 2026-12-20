// Telefon yükü gönderici (CepIstemcisi'nden taşındı): iş kartı ya da işlem kaydı açar, giden kutusuna yazar.
import type { TelYuk } from '@ofis/mobil-protokol';
import { fotoIlerlet, isKartiEkle, islemKaydiEkle, type DurumDeposu, type IsKarti } from './durum.js';
import { fotolariKuyrugaAl, type FotoPlani } from './fotoGonder.js';
import { kayitHataKodu, type GidenKutusu } from './gidenKutusu.js';
import { arkaPlanEsitle } from './push.js';

export type KartGirdisi = Pick<IsKarti, 'metin' | 'projeId' | 'calisanId' | 'foto'>;

export type GondericiBaglami = {
  durum: DurumDeposu;
  giden: GidenKutusu;
  saat: () => number;
  /** İş kartı dilimini önbelleğe yazar. */
  islerYaz: () => Promise<void>;
  wsAcikMi: () => boolean;
  swKaydi?: (() => Promise<ServiceWorkerRegistration | null>) | undefined;
};

/** Yükü gönderir; kayıt bile oluşmazsa kart/işlem ret olarak kapanır ve hata yeniden atılır. */
export async function yukGonder(b: GondericiBaglami, yuk: TelYuk, kart?: KartGirdisi, plan?: FotoPlani, sahip = yuk.islemId): Promise<string> {
  const simdi = b.saat();
  b.durum.guncelle((a) =>
    kart === undefined
      ? islemKaydiEkle(a, yuk.islemId, yuk.tur, simdi)
      : isKartiEkle(a, { islemId: yuk.islemId, ...kart, durum: 'telefonda', olaylar: [], olusturuldu: simdi, guncellendi: simdi }),
  );
  await b.islerYaz();
  try {
    if (plan !== undefined && (yuk.tur === 'is.gonder' || yuk.tur === 'is.yanitla')) {
      await fotolariKuyrugaAl(b.giden, plan, sahip, yuk);
      void b.giden.bosalt().catch(() => undefined);
      // WS açıkken worker HTTP'den aynı parçaları yüklemesin; kapalıyken sayfa kapansa da sürsün.
      if (!b.wsAcikMi()) void b.swKaydi?.().then((kayit) => arkaPlanEsitle(kayit)).catch(() => undefined);
    } else await b.giden.ekle(yuk);
  } catch (h) {
    // Kayıt bile oluşmadı (eşleme yok, fotoğraf kuyruğu ya da depolama dolu): kart/işlem ret olarak kapanır.
    if (plan !== undefined) b.durum.guncelle((a) => fotoIlerlet(a, sahip, 'reddedildi'));
    const kod = kayitHataKodu(h);
    b.durum.guncelle((a) => ({
      ...a,
      isler: a.isler.map((x) => (x.islemId === yuk.islemId ? { ...x, durum: 'ret' as const, kod } : x)),
      islemler: a.islemler[yuk.islemId] === undefined ? a.islemler : { ...a.islemler, [yuk.islemId]: { tur: yuk.tur, durum: 'ret', kod, zaman: simdi } },
    }));
    await b.islerYaz();
    throw h;
  }
  return yuk.islemId;
}
