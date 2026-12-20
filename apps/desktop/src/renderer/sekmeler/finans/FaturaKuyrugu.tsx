import { useEffect, useState } from 'react';
import { FaturaAyarSonucuSemasi, FaturaGerekliSonucuSemasi, FaturaKartAcSonucuSemasi, FaturaKuyrukSonucuSemasi, type FaturaKuyrukSatiri, type FaturaSinifi, type FaturaVarsayilani } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni, type Sonuc } from '../../durum/istemci.js';
import { AramaKutusu } from '../../ortak/AramaKutusu.js';
import { aramaSuz } from '../../ortak/arama.js';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../../tasarim/Durum.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { paraToplamiParcalari } from '../musteriler/musteriGosterim.js';
import { MusteriDetay } from '../musteriler/MusteriDetay.js';
import { BELGE_TURU_ETIKETLERI, FATURA_DURUM_ETIKETLERI, FATURA_NEDEN_ETIKETLERI, FATURA_SINIF_ETIKETLERI } from './faturaGosterim.js';
import './fatura.css';

export function FaturaKuyrugu({ aktif, onayAc }: { aktif: boolean; onayAc: (oneriId: number) => void }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const [sinif, setSinif] = useState<FaturaSinifi | ''>('');
  const [arama, setArama] = useState('');
  const [musteriId, setMusteriId] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const [islemHatasi, setIslemHatasi] = useState<string | null>(null);
  // Sınıf süzgeci host'ta uygulanır: 500 satır sınırı seçili sınıfın kayıtlarını kırpmasın.
  const { veri, hata, yukleniyor, yenile } = useVeri(() => istemci.cagir('fatura.kuyruk', sinif === '' ? {} : { sinif }, FaturaKuyrukSonucuSemasi), `fatura-kuyruk:${sinif}`, aktif && !kayitModu);
  useEffect(() => olaylar.dinle((o) => { if (o.type === 'musteri.guncellendi' || o.type === 'oneri.guncellendi') yenile(); }));
  async function kartAc(odemeId: string) {
    setMesgul(true); setIslemHatasi(null);
    const s = await istemci.cagir('fatura.kartAc', { odemeId }, FaturaKartAcSonucuSemasi);
    setMesgul(false); if (s === null) return;
    if (!s.ok) { setIslemHatasi(hataMetni(s)); return; } onayAc(s.veri.oneriId);
  }
  // Varsayılan ve alacak işareti yalnız yereldir; host kartları hemen yeniden kurar.
  async function yerelYaz(cagri: () => Promise<Sonuc<unknown> | null>) {
    setMesgul(true); setIslemHatasi(null);
    const s = await cagri(); setMesgul(false);
    if (s !== null && !s.ok) setIslemHatasi(hataMetni(s));
    yenile();
  }
  const varsayilanYaz = (v: FaturaVarsayilani) => void yerelYaz(() => istemci.cagir('fatura.ayarKaydet', { varsayilan: v }, FaturaAyarSonucuSemasi));
  const isaretle = (odemeId: string, gerekli: boolean | null) => void yerelYaz(() => istemci.cagir('fatura.gerekli', { odemeId, gerekli }, FaturaGerekliSonucuSemasi));
  const isaretDugmesi = (s: FaturaKuyrukSatiri) => s.varsayilanMuaf === true
    ? <button type="button" disabled={mesgul} onClick={() => isaretle(s.odemeId, true)}>Fatura gerekli</button>
    : s.gerekli === true ? <button type="button" disabled={mesgul} onClick={() => isaretle(s.odemeId, null)}>Varsayılana dön</button> : null;
  if (kayitModu || veri?.gizli) return <p role="status">Kayıt modunda gizli</p>;
  if (musteriId !== null) return <MusteriDetay musteriId={musteriId} aktif={aktif} onGeri={() => setMusteriId(null)} />;
  const satirlar = aramaSuz((veri?.satirlar ?? []).filter((s) => sinif === '' || s.sinif === sinif), arama, (s) => [s.musteriAdi, s.aciklama, s.fatura?.belgeNo]);
  return <section aria-label="Fatura kuyruğu"><h3>Fatura kuyruğu</h3>
    {(hata ?? islemHatasi) !== null && <HataSeridi metin={hata ?? islemHatasi ?? ''} yenidenDene={yenile} mesgul={yukleniyor} />}
    {veri === null && yukleniyor && <Yukleniyor metin="Yükleniyor…" />}
    {veri !== null && !veri.hazir && <p role="status">Showcase v4 kesiti bekleniyor</p>}
    {veri?.hazir && <><div className="fatura-ozet">{veri.ozet.map((o) => <div className="t-kart" key={o.sinif}><strong>{FATURA_SINIF_ETIKETLERI[o.sinif]}: {o.adet}</strong>{paraToplamiParcalari(o.toplam).map((p) => <div key={p.paraBirimi}>{p.metin}</div>)}</div>)}</div>
      {veri.varsayilan !== undefined && <label>Fatura varsayılanı <select value={veri.varsayilan} disabled={mesgul} onChange={(e) => { const v = e.target.value; if (v === 'gerekmez' || v === 'gerekli') varsayilanYaz(v); }}><option value="gerekmez">Fatura gerekmez (işaretlenmedikçe)</option><option value="gerekli">Fatura gerekli</option></select></label>}
      <label>Sınıf <select value={sinif} onChange={(e) => { const v = e.target.value; if (v === '' || v in FATURA_SINIF_ETIKETLERI) setSinif(v as FaturaSinifi | ''); }}><option value="">Tümü</option>{Object.entries(FATURA_SINIF_ETIKETLERI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <AramaKutusu deger={arama} degisti={setArama} ad="Faturalarda ara" sonuc={satirlar.length} />
      {veri.kirpildi && <p>İlk {veri.satirlar.length} kayıt gösteriliyor.</p>}
      {satirlar.length === 0 ? <BosDurum metin="Fatura kaydı yok." /> : <div className="tablo-kaydirma musteri-tablo-kabi" role="region" aria-label="Fatura kuyruğu tablosu" tabIndex={0}><table className="musteri-tablo"><thead><tr><th scope="col">Müşteri</th><th scope="col">Açıklama</th><th scope="col">Tutar</th><th scope="col">Vade / ödeme</th><th scope="col">Belge</th><th scope="col">İşlem</th></tr></thead><tbody>{satirlar.map((s) => <tr key={s.odemeId}><th scope="row">{s.musteriAdi}</th><td>{s.aciklama}</td><td>{s.tutar === null ? '—' : paraMetni(s.tutar.kurus, s.tutar.paraBirimi)}</td><td>{tarihMetni(s.odemeTarihi ?? s.vade)}</td><td><DurumRozeti ton={s.sinif === 'dogrulanacak' ? 'uyari' : 'durgun'} etiket={FATURA_SINIF_ETIKETLERI[s.sinif]} kucuk />{s.varsayilanMuaf === true && <> <DurumRozeti ton="durgun" etiket="Varsayılan" kucuk /></>}{s.neden && <div>{FATURA_NEDEN_ETIKETLERI[s.neden]}</div>}{s.fatura && <div>{BELGE_TURU_ETIKETLERI[s.fatura.tur]} · {FATURA_DURUM_ETIKETLERI[s.fatura.durum]} · {s.fatura.belgeNo ?? '—'}</div>}</td><td>{s.kartAcilabilir && <button type="button" disabled={mesgul} onClick={() => void kartAc(s.odemeId)}>Onay kutusunda aç</button>}{s.sinif === 'dogrulanacak' && <button type="button" onClick={() => setMusteriId(s.musteriId)}>Müşteride aç</button>}{isaretDugmesi(s)}{!s.kartAcilabilir && s.sinif !== 'dogrulanacak' && isaretDugmesi(s) === null && '—'}</td></tr>)}</tbody></table></div>}
    </>}
  </section>;
}
