// Eksikler işlem satırları: açık alacak silme (sebep zorunlu) ve teklif düzeltme. Gönderim `musteri.eksikIslemAc` ile onay kartı açar;
// Showcase'e doğrudan yazım yok. Sunucu hatası ve "kart açıldı" bilgisi müşteri bloğunun alt şeridinde görünür.
import { useId, useState } from 'react';
import { TeklifDurumuSemasi, type EksikHizmet, type EksikOdeme, type EksikTeklif, type MusteriEksikIslemAcParams, type TeklifDurumu } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../../ortak/bicim.js';
import { DurumRozeti } from '../../../tasarim/Rozet.js';
import { TEKLIF_DURUMU_ETIKETLERI } from '../musteriGosterim.js';
import { TutarAlani } from './EksikHizmetSatiri.js';
import { EKSIK_ALAN_ETIKETLERI } from './eksikMantik.js';
import { BOS_TEKLIF_TASLAGI, odemeSilmeParametreleri, taslakTeklifParaBirimi, teklifDegistiMi, teklifKartParametreleri, type TeklifTaslagi } from './islemMantik.js';

/** Kartı açar; true dönerse satır formunu kapatır. */
export type IslemAc = (p: MusteriEksikIslemAcParams) => Promise<boolean>;

function OdemeSatiri({ o, mesgul, islemAc }: { o: EksikOdeme; mesgul: boolean; islemAc: IslemAc }) {
  const kimlik = useId();
  const [acik, setAcik] = useState(false);
  const [sebep, setSebep] = useState('');
  const sonuc = odemeSilmeParametreleri(o.odemeId, sebep);
  const neden = o.yazilabilir ? null : o.faturali ? 'Faturalı ödeme silinemez.' : 'Bu ödeme Ofis\'ten silinemez (teklif taksidi ya da kayıt güncel değil).';
  return (
    <li className="eksik-odeme">
      <div className="eksik-odeme-ozet">
        <span className="eksik-odeme-ad">{o.aciklama || 'Açıklamasız ödeme'}</span>
        <span className="t-meta">Vade {tarihMetni(o.vade)} · {o.tutar === null ? 'Tutar yok' : paraMetni(o.tutar.kurus, o.tutar.paraBirimi)}</span>
        <DurumRozeti ton={o.durum === 'gecikti' ? 'hata' : 'uyari'} etiket={o.durum === 'gecikti' ? 'Gecikmiş' : 'Bekliyor'} kucuk />
        {o.faturali && <DurumRozeti ton="durgun" etiket="Faturalı" kucuk />}
        {!acik && (
          <button type="button" className="ikincil kucuk" disabled={!o.yazilabilir || mesgul} aria-describedby={neden === null ? undefined : `${kimlik}-neden`} onClick={() => setAcik(true)}>Sil</button>
        )}
      </div>
      {neden !== null && <p id={`${kimlik}-neden`} className="t-meta">{neden}</p>}
      {acik && (
        <div className="eksik-odeme-form">
          <label htmlFor={`${kimlik}-sebep`}>Silme sebebi (zorunlu)
            <input id={`${kimlik}-sebep`} maxLength={500} autoComplete="off" value={sebep} aria-invalid={!sonuc.ok && !sonuc.bos || undefined}
              aria-describedby={!sonuc.ok && !sonuc.bos ? `${kimlik}-sorun` : undefined} onChange={(e) => setSebep(e.target.value)} /></label>
          {!sonuc.ok && !sonuc.bos && <p id={`${kimlik}-sorun`} className="eksik-sorunlar">{sonuc.hata}</p>}
          <div className="eksik-eylemler">
            <button type="button" disabled={mesgul || !sonuc.ok}
              onClick={() => { if (sonuc.ok) void islemAc(sonuc.params).then((ok) => { if (ok) { setAcik(false); setSebep(''); } }); }}>Silme kartı aç</button>
            <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => { setAcik(false); setSebep(''); }}>Vazgeç</button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Hizmetin açık alacakları; yalnız ödeme eksiği olan hizmette (pasif açık ödeme, tutarsız ödeme) gösterilir. */
export function OdemeListesi({ h, mesgul, islemAc }: { h: EksikHizmet; mesgul: boolean; islemAc: IslemAc }) {
  if (h.acikOdemeler.length === 0 || !(h.eksikler.includes('pasif_acik_odeme') || h.eksikler.includes('odeme_tutar'))) return null;
  const tutarsiz = h.eksikler.includes('odeme_tutar');
  return (
    <section className="eksik-odemeler" aria-label={`Açık ödemeler: ${h.tanimlayici ?? h.etiket ?? h.tur}`}>
      <h4>Açık ödemeler ({h.acikOdemeAdedi})</h4>
      {tutarsiz && <p className="t-meta">{EKSIK_ALAN_ETIKETLERI.odeme_tutar} ({h.tutarsizOdemeAdedi}); tutar Ofis'ten girilemez, gerekirse ödemeyi sil.</p>}
      <ul>{h.acikOdemeler.map((o) => <OdemeSatiri key={o.odemeId} o={o} mesgul={mesgul} islemAc={islemAc} />)}</ul>
      {h.acikOdemeAdedi > h.acikOdemeler.length && <p className="t-meta">İlk {h.acikOdemeler.length} ödeme gösteriliyor.</p>}
    </section>
  );
}

function TeklifSatiri({ q, mesgul, islemAc }: { q: EksikTeklif; mesgul: boolean; islemAc: IslemAc }) {
  const kimlik = useId();
  const [t, setT] = useState<TeklifTaslagi>(BOS_TEKLIF_TASLAGI);
  const yaz = q.yazilabilir;
  const sonuc = teklifKartParametreleri(q, t);
  const sorun = teklifDegistiMi(q, t) && !sonuc.ok && !sonuc.bos ? sonuc.hata : null;
  const durum = t.durum ?? q.durum;
  const guncel = [
    q.toplam === null ? 'Toplam yok' : paraMetni(q.toplam.kurus, q.toplam.paraBirimi),
    q.gecerlilik === null ? 'Geçerlilik yok' : `Geçerli ${tarihMetni(q.gecerlilik)}`,
  ];
  return (
    <fieldset className="eksik-hizmet">
      <legend>Teklif · {q.baslik || 'Başlıksız'} <DurumRozeti ton="durgun" etiket={TEKLIF_DURUMU_ETIKETLERI[q.durum]} kucuk /></legend>
      <p className="t-meta eksik-guncel">{guncel.join(' · ')}</p>
      <p className="eksik-rozetler">{q.eksikler.map((e) => <DurumRozeti key={e} ton="uyari" etiket={EKSIK_ALAN_ETIKETLERI[e]} kucuk />)}</p>
      {!yaz && <p className="t-meta">Bu teklif Ofis'ten yazılamıyor (revizyon yok ya da müşteri arşivli).</p>}
      <div className="eksik-alanlar">
        <TutarAlani kimlik={kimlik} tutar={t.toplam} paraBirimi={taslakTeklifParaBirimi(q, t)} degistir={(y) => setT({ ...t, ...y.tutar === undefined ? {} : { toplam: y.tutar }, ...y.paraBirimi === undefined ? {} : { paraBirimi: y.paraBirimi } })}
          gecersiz={sorun !== null} sorunKimligi={`${kimlik}-sorun`} pasif={!yaz} />
        <label htmlFor={`${kimlik}-gecerlilik`}>Geçerlilik
          <input id={`${kimlik}-gecerlilik`} type="date" disabled={!yaz || t.gecerlilikKaldir} value={t.gecerlilik} onChange={(e) => setT({ ...t, gecerlilik: e.target.value })} /></label>
        <label htmlFor={`${kimlik}-durum`}>Durum
          <select id={`${kimlik}-durum`} disabled={!yaz} value={durum}
            onChange={(e) => { const x = TeklifDurumuSemasi.safeParse(e.target.value); if (x.success) setT({ ...t, durum: x.data }); }}>
            {TeklifDurumuSemasi.options.map((o: TeklifDurumu) => <option key={o} value={o}>{TEKLIF_DURUMU_ETIKETLERI[o]}</option>)}
          </select></label>
      </div>
      <div className="eksik-eylemler">
        {q.gecerlilik !== null && (
          <label className="satir-etiketi">
            <input type="checkbox" disabled={!yaz} checked={t.gecerlilikKaldir} onChange={(e) => setT({ ...t, gecerlilikKaldir: e.target.checked, gecerlilik: '' })} />
            Geçerlilik tarihini kaldır
          </label>
        )}
      </div>
      {t.durum === 'kabul' && q.durum !== 'kabul' && <p className="t-meta" role="status">Kabul edilince müşteri aktif olur.</p>}
      <p id={`${kimlik}-sorun`} className="eksik-sorunlar" aria-live="polite">{sorun}</p>
      <div className="eksik-eylemler">
        <button type="button" disabled={mesgul || !yaz || !sonuc.ok}
          onClick={() => { if (sonuc.ok) void islemAc(sonuc.params).then((ok) => { if (ok) setT(BOS_TEKLIF_TASLAGI); }); }}>Teklif düzeltme kartı aç</button>
      </div>
    </fieldset>
  );
}

/** Eksiği olan teklifler; müşteri bloğunda hizmet satırlarından sonra. */
export function TeklifListesi({ teklifler, mesgul, islemAc }: { teklifler: readonly EksikTeklif[]; mesgul: boolean; islemAc: IslemAc }) {
  const satirlar = teklifler.filter((q) => q.eksikler.length > 0);
  if (satirlar.length === 0) return null;
  return <>{satirlar.map((q) => <TeklifSatiri key={q.teklifId} q={q} mesgul={mesgul} islemAc={islemAc} />)}</>;
}
