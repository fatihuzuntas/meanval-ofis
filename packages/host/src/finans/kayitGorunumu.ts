import { createHmac, randomBytes } from 'node:crypto';
import {
  FINANS_KAYIT_METINLERI as METIN, vadeTuruEtiketi, type FinansGorunumu, type VadeListeSonucu,
} from '@ofis/contracts';
import { bosParaToplami } from './hesap.js';

const anahtar = randomBytes(32);

function opakId(id: string): string {
  return createHmac('sha256', anahtar).update(id).digest('base64url');
}

export function finansKayitGorunumu(g: FinansGorunumu): FinansGorunumu {
  const musteriler = new Map<string, string>();
  const adAl = (id: string): string => {
    const mevcut = musteriler.get(id);
    if (mevcut !== undefined) return mevcut;
    const yeni = METIN.musteri(musteriler.size + 1);
    musteriler.set(id, yeni);
    return yeni;
  };
  const bosDilim = ({ dilim, taksitAdedi, hizmetAdedi }: FinansGorunumu['dilimler']['bugun']) => ({
    dilim, taksitAdedi, hizmetAdedi, tahsilat: bosParaToplami(), yenileme: bosParaToplami(),
  });
  return {
    kurum: g.kurum, durum: g.durum, elleYenileGerekli: g.elleYenileGerekli, eskiVeriEtiketi: g.eskiVeriEtiketi,
    isGunu: g.isGunu, sonBasariliYenilemeMs: g.sonBasariliYenilemeMs, sunucuZamani: g.sunucuZamani,
    taksitler: g.taksitler.map((t, i) => ({
      id: opakId(t.id), kaynak: t.kaynak, kurum: t.kurum, musteriId: opakId(t.musteriId),
      musteriAd: adAl(t.musteriId), etiket: METIN.taksit(i + 1), vadeTarihi: t.vadeTarihi,
      kalanGun: t.kalanGun, dilim: t.dilim, saklananDurum: t.saklananDurum, etkinDurum: t.etkinDurum,
      tutarKurus: null, paraBirimi: t.paraBirimi, hizmetId: t.hizmetId === null ? null : opakId(t.hizmetId),
    })),
    hizmetler: g.hizmetler.map(h => ({
      id: opakId(h.id), kaynak: h.kaynak, kurum: h.kurum, musteriId: opakId(h.musteriId),
      musteriAd: adAl(h.musteriId), hizmetTuru: h.hizmetTuru, etiket: METIN.hizmet(h.hizmetTuru), saglayici: null,
      vadeTarihi: h.vadeTarihi, kalanGun: h.kalanGun, dilim: h.dilim, tarihEksik: h.tarihEksik,
      vadeDurumEtiketi: h.tarihEksik ? METIN.tarihEksik : null, tutarKurus: null, paraBirimi: h.paraBirimi,
      alanAdi: null, domainSahibi: null, domainBitisTarihi: h.domainBitisTarihi,
      domainUyusmazligi: h.domainUyusmazligi === null ? null : {
        hizmetBitisTarihi: h.domainUyusmazligi.hizmetBitisTarihi, domainBitisTarihi: h.domainUyusmazligi.domainBitisTarihi,
        uyari: METIN.domainUyusmazligi,
      },
      eslestirmeGerekli: h.eslestirmeGerekli, bagliTaksitIdleri: h.bagliTaksitIdleri.map(opakId),
      ...(h.toplamaDahil === undefined ? {} : { toplamaDahil: h.toplamaDahil }),
    })),
    dilimler: {
      gecikmis: bosDilim(g.dilimler.gecikmis),
      bugun: bosDilim(g.dilimler.bugun),
      gun_1_7: bosDilim(g.dilimler.gun_1_7),
      gun_8_30: bosDilim(g.dilimler.gun_8_30),
      ileri: bosDilim(g.dilimler.ileri),
      tarih_eksik: bosDilim(g.dilimler.tarih_eksik),
    },
    tahsilatToplami: bosParaToplami(),
    yenilemeToplami: bosParaToplami(),
    uyarilar: g.uyarilar.map(u => ({
      kod: u.kod, kaynakId: opakId(u.kaynakId), musteriId: opakId(u.musteriId), mesaj: u.kod,
      ...(u.hizmetBitisTarihi === undefined ? {} : { hizmetBitisTarihi: u.hizmetBitisTarihi }),
      ...(u.domainBitisTarihi === undefined ? {} : { domainBitisTarihi: u.domainBitisTarihi }),
    })),
    hatalar: g.hatalar.map(h => ({
      zamanMs: h.zamanMs, kod: h.kod, mesaj: h.kod,
      ...(h.httpDurum === undefined ? {} : { httpDurum: h.httpDurum }),
      ...(h.retryAfterSn === undefined ? {} : { retryAfterSn: h.retryAfterSn }),
    })),
  };
}

export function vadeKayitGorunumu(v: VadeListeSonucu): VadeListeSonucu {
  return {
    isGunu: v.isGunu, durum: v.durum, eskiVeriEtiketi: v.eskiVeriEtiketi,
    kalemler: v.kalemler.filter(k => k.sinif === 'is').map(k => ({
      kaynak: k.kaynak, kaynakId: opakId(k.kaynakId), kurum: k.kurum, tur: k.tur, yon: k.yon,
      vade: k.vade, kalanGun: k.kalanGun, dilim: k.dilim, etiket: vadeTuruEtiketi(k.kaynak, k.tur), sinif: k.sinif,
      // Grup kimliği opaklaşır (taksit grubu ham hizmet kimliği taşıyabilir); bağ durumu adsızdır.
      ...(k.grup === undefined ? {} : { grup: opakId(k.grup) }),
      ...(k.bagDurumu === undefined ? {} : { bagDurumu: k.bagDurumu }),
      ...(k.ekTarih === undefined ? {} : { ekTarih: k.ekTarih }),
      ...(k.uyari === undefined ? {} : { uyari: 'Uyarı' }),
    })),
    toplamlar: { tahsil: bosParaToplami(), yenile: bosParaToplami(), ode: bosParaToplami() },
    ipuclari: [],
  };
}
