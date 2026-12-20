// `ofis-finans` yazım araçları: her biri Onay kutusu kartı açar ve (doğrudan yazımda) önizleyip uygular. Her araç hedef
// kaydın müşterisini adlandırır (`musteriId`); kayıt başka müşterininse reddedilir, müşteri bu koşuda okunmadıysa yalnız
// kart açılır. `odeme_sil` ve `fatura_toplu_gerekmez` kalkanın onay kartına düşer (karar `kalkan/karar.ts`'te).
import { BakimOneriTuruSemasi } from '@ofis/contracts';
import type { YazimKuyrugu } from './hiz.js';
import { aracTanimi, type AracOrtami, type FinansAraci } from './araclar.js';
import { topluGerekmez } from './toplu.js';
import { FinansHatasi, type FinansKosu, type FinansServisleri } from './tipler.js';
import { FinansYazici, type YazimKapsami } from './yazim.js';
import { ProjeTahsilatZinciri } from './zincir.js';

const BAKIM_TURLERI: ReadonlySet<string> = new Set(BakimOneriTuruSemasi.options);

export function yazimAraclari(s: FinansServisleri, kosu: FinansKosu, kuyruk: YazimKuyrugu): FinansAraci[] {
  const o: AracOrtami = { s, kosu };
  const yazici = new FinansYazici(s, kosu, kuyruk);
  const zincir = new ProjeTahsilatZinciri(s, yazici);
  const kapsam = (musteriId: string, hedef: string | null | undefined): YazimKapsami => {
    if (hedef === undefined) throw new FinansHatasi('kayit_yok', 'Hedef kayıt yansımada yok');
    return { musteriId, hedefMusteri: hedef };
  };
  const odeme = (id: string): string | undefined => {
    const x = s.musteri.depo.odeme(id);
    return x === null || x.silindi_at !== null ? undefined : x.musteri_id;
  };
  const teklif = (id: string): string | undefined => {
    const x = s.musteri.depo.teklif(id);
    return x === null || x.silindi_at !== null ? undefined : x.musteri_id;
  };
  const kart = (id: number): { tur: string; musteri_id: string | null } | undefined =>
    s.db.get<{ tur: string; musteri_id: string | null }>('SELECT tur, musteri_id FROM musteri_oneri WHERE id = ?', id);
  return [
    aracTanimi('kayit_duzelt', 'Müşteri kaydı düzeltmesi (changeset): mevcut ya da yeni müşteri, alan güncellemeleri ve yeni hizmetler. '
      + 'Yeni müşteri her zaman kullanıcının onay kartına düşer.',
    true, o, (p) => {
      const k = p.musteri.mod === 'mevcut'
        ? kapsam(p.musteri.musteriId, s.musteri.depo.musteri(p.musteri.musteriId) === null ? undefined : p.musteri.musteriId)
        : { musteriId: null, hedefMusteri: null };
      return yazici.yaz(() => s.kayitKartAc(p).oneriId, { kapsam: k });
    }),
    aracTanimi('teklif_duzelt', 'Teklif düzeltmesi: toplam, para birimi, geçerlilik ya da durum (ör. kabul).', true, o,
      (p) => yazici.yaz(() => s.islemAc({ tur: 'teklif_duzeltme', teklifId: p.teklifId, set: p.set }).oneriId,
        { kapsam: kapsam(p.musteriId, teklif(p.teklifId)) })),
    aracTanimi('bakim_karti_uygula', 'Açık bakım kartını (yıllık ücret, yenileme, fiyat, tahsilat) girdisiyle uygular.', true, o, (p) => {
      const k = kart(p.oneriId);
      if (k === undefined) throw new FinansHatasi('oneri_yok', 'Kart yok');
      if (!BAKIM_TURLERI.has(k.tur)) throw new FinansHatasi('girdi_gecersiz', 'Bu araç yalnız bakım kartlarını uygular');
      return yazici.yaz(() => p.oneriId, { kapsam: kapsam(p.musteriId, k.musteri_id), ...(p.girdi === undefined ? {} : { girdi: p.girdi }) });
    }),
    aracTanimi('fatura_gerekmez', 'Alacağa "fatura gerekmez" işareti (gerekçeli).', true, o,
      (p) => yazici.faturaGerekmez(p.odemeId, p.gerekce, kapsam(p.musteriId, odeme(p.odemeId)))),
    aracTanimi('odendi', 'Açık alacağı ödendi olarak kapatır (tarih ≤ bugün, isteğe bağlı dekont).', true, o,
      (p) => yazici.yaz(() => s.islemAc({ tur: 'odeme_odendi', odemeId: p.odemeId, tarih: p.tarih, dekont: p.dekont ?? null }).oneriId,
        { kapsam: kapsam(p.musteriId, odeme(p.odemeId)) })),
    aracTanimi('proje_tahsilati',
      'Proje bedeli tahsilatı (TRY): teklif yoksa ana teklifi açar, kabul eder, taksit planını yazar, ödenen taksitleri kapatır; '
      + 'faturali false ise (varsayılan) ödenenlere "fatura gerekmez". Yarıda kalırsa aynı girdiyle (aynı islemAnahtari) yeniden çağır.',
      true, o, (p) => zincir.calistir(p)),
    aracTanimi('odeme_sil', 'Açık alacağı siler (gerekçeli). Kullanıcının onay kartına düşer.', true, o,
      (p) => yazici.yaz(() => s.islemAc({ tur: 'odeme_silme', odemeId: p.odemeId, sebep: p.sebep }).oneriId,
        { kapsam: kapsam(p.musteriId, odeme(p.odemeId)) })),
    aracTanimi('fatura_toplu_gerekmez',
      'Toplu "fatura gerekmez" kartını (oneriId + kartlar aracındaki kalemOzeti) gerekçeyle uygular. Kullanıcının onay kartına düşer.',
      true, o, (p) => topluGerekmez(s, yazici, p)),
  ];
}
