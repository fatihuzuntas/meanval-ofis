import { OdemeDurumuSemasi, type BakimHizmetAdimi, type BakimSeritSonucu } from '@ofis/contracts';
import { gunFarki } from '../finans/tarih.js';
import { MUSTERI_YANIT_BAYT_BUTCESI, sirayiKirp } from '../musteri/butce.js';
import { dahilMi, donemAlacaklari, etkinHizmet, type BekciSonucu } from './bekci.js';
import { donemSinirlari, mevcutDonem } from './donem.js';
import type { BakimPlanGirdisi } from './plan.js';
import { takvimAdimi } from './takvim.js';

export const GIZLI_SERIT: BakimSeritSonucu = {
  gizli: true, baslangicAy: null, aylar: 12, bakim: null, alacaklar: [], bitisler: [], odemeler: [], adimlar: [],
};

export function hizmetAdimlari({ hizmetler, odemeler, bugun, odeyecekler }: BakimPlanGirdisi): BakimHizmetAdimi[] {
  return hizmetler.filter(etkinHizmet).flatMap((h): BakimHizmetAdimi[] => {
    if (h.tur === 'bakim') {
      if (h.kok_tarih === null) return [{ hizmetId: h.id, kalemTuru: 'bakim', adim: null, donemBitis: h.donem_bitis }];
      const d = donemSinirlari(h.kok_tarih, (mevcutDonem(h.kok_tarih, bugun) || 1));
      const sonraki = donemSinirlari(h.kok_tarih, d.k + 1);
      const hedef = bugun >= d.baslangic && gunFarki(sonraki.baslangic, bugun) <= 45 ? sonraki : d;
      const alacaklar = donemAlacaklari(odemeler, h.id, hedef.bitis);
      const tamam = dahilMi(h, hedef) || (alacaklar.length > 0 && alacaklar.every((o) => o.durum === 'odendi'));
      return [{ hizmetId: h.id, kalemTuru: 'bakim', donemBitis: hedef.bitis,
        adim: tamam ? null : takvimAdimi('bakim', gunFarki(hedef.baslangic, bugun)) }];
    }
    // Ödeyecek etiketi (üçüncü kişi) olan kalem de müşteri öder sayılır: Kullanıcıya yine hatırlatılır.
    const kalemTuru = odeyecekler?.has(h.id) === true || h.odeyen === 'musteri' ? 'musteri_oder'
      : h.odeyen === 'biz' && h.yansitma === 'ayri' ? 'biz_oder_yansit' : null;
    return kalemTuru === null ? [] : [{ hizmetId: h.id, kalemTuru, donemBitis: h.donem_bitis,
      adim: takvimAdimi(kalemTuru, gunFarki(h.donem_bitis, bugun)) }];
  });
}

function ayBaslangici(bugun: string, fark: number): string {
  const t = new Date(`${bugun.slice(0, 7)}-01T00:00:00Z`);
  t.setUTCMonth(t.getUTCMonth() + fark);
  return t.toISOString().slice(0, 10);
}

export function seritGorunumu(g: BakimPlanGirdisi, sonuc: BekciSonucu): BakimSeritSonucu {
  const baslangic = ayBaslangici(g.bugun, -2);
  const bitis = ayBaslangici(g.bugun, 10);
  const pencerede = (gun: string): boolean => baslangic <= gun && gun < bitis;
  const h = g.hizmetler.find((s) => s.tur === 'bakim' && etkinHizmet(s));
  let bakim: BakimSeritSonucu['bakim'] = null;
  if (h?.kok_tarih != null) {
    const kokGun = h.kok_tarih;
    const donemler: NonNullable<BakimSeritSonucu['bakim']>['donemler'] = [];
    for (let k = Math.max(1, mevcutDonem(kokGun, baslangic)); ; k += 1) {
      const d = donemSinirlari(kokGun, k);
      if (d.baslangic >= bitis) break;
      const alacaklar = donemAlacaklari(g.odemeler, h.id, d.bitis);
      const odenen = alacaklar.filter((o) => o.durum === 'odendi').length;
      const durum = dahilMi(h, d) ? 'dahil' : alacaklar.length === 0 ? (d.baslangic > g.bugun ? 'gelecek' : 'alacak_yok')
        : odenen === alacaklar.length ? 'odendi' : odenen > 0 ? 'kismi' : 'acik';
      donemler.push({ ...d, durum });
    }
    bakim = { hizmetId: h.id, kokGun, donemler };
  }
  const odemeler = g.odemeler.filter((o) => o.silindi_at === null);
  const para = (o: (typeof odemeler)[number]) =>
    ({ odemeId: o.id, tutarKurus: o.tutar_kurus, paraBirimi: o.para_birimi });
  const serit: BakimSeritSonucu = {
    gizli: false, baslangicAy: baslangic.slice(0, 7), aylar: 12, bakim,
    alacaklar: odemeler.flatMap((o) => {
      const durum = OdemeDurumuSemasi.safeParse(o.durum);
      return durum.success && pencerede(o.vade) ? [{ ...para(o), hizmetId: o.hizmet_id, vade: o.vade,
        durum: durum.data, donemBitis: o.donem_bitis, bolunenId: o.bolunen_id }] : [];
    }),
    bitisler: g.hizmetler.filter((s) => etkinHizmet(s) && s.tur === 'alan_adi' && pencerede(s.donem_bitis))
      .map((s) => ({ hizmetId: s.id, bitis: s.donem_bitis })),
    odemeler: odemeler.flatMap((o) => o.durum === 'odendi' && o.odeme_tarihi !== null && pencerede(o.odeme_tarihi)
      ? [{ ...para(o), tarih: o.odeme_tarihi }] : []),
    adimlar: hizmetAdimlari(g).filter((a) => a.kalemTuru !== 'bakim' || sonuc.kapsam === 'icinde'),
  };
  return bakimYanitiSigdir(serit, [serit.alacaklar, serit.bitisler, serit.odemeler, serit.adimlar]);
}

export function bakimYanitiSigdir<T extends object>(sonuc: T, diziler: readonly unknown[][]): T & { kirpildi?: true } {
  const boyut = Buffer.byteLength(JSON.stringify(sonuc), 'utf8');
  if (boyut <= MUSTERI_YANIT_BAYT_BUTCESI) return sonuc;
  sirayiKirp(diziler, [], boyut + 20, MUSTERI_YANIT_BAYT_BUTCESI);
  return { ...sonuc, kirpildi: true };
}
