// Bakım kartı girdi formu: eylem seçimi + eyleme göre alanlar. Gönderim yalnız önizleme isteği açar;
// Showcase'e yazım ayrı onay diyaloğundan geçer.
import { useId, useState } from 'react';
import { karsilikKurus, type BakimEylemi, type OneriGirdisi, type OneriKarti } from '@ofis/contracts';
import { BOS_FORM, EYLEM_ETIKETLERI, girdiOlustur, kartEylemleri, kurusMetni, paraEtiketi, tlTahsilatGerekli, tutarKurusu, yuzdeBazPuani, yuzdeyleBol, type FormDegerleri } from './onayMantik.js';
import { paraMetni } from '../../ortak/bicim.js';
import { bugunGunu, kurDayanagiMetni, kurE4Cevir } from '../../ortak/kurGosterim.js';

function baslangic(k: OneriKarti): FormDegerleri {
  const v = k.veri;
  const tutar = 'tutarKurus' in v && v.tutarKurus !== null ? kurusMetni(v.tutarKurus) : '';
  return { ...BOS_FORM, tutar, kok: v.tur === 'yillik_ucret_ihlali' ? v.kokOnerisi ?? '' : '' };
}

function toplamKurus(k: OneriKarti): { kurus: number; para: string } | null {
  return k.veri.tur === 'tahsilat' ? { kurus: k.veri.tutarKurus, para: k.veri.paraBirimi } : null;
}

export function GirdiFormu({ kart, mesgul, gonder }: { kart: OneriKarti; mesgul: boolean; gonder: (g: OneriGirdisi) => void }) {
  const eylemler = kartEylemleri(kart);
  const kimlik = useId();
  const [eylem, setEylem] = useState<BakimEylemi | undefined>(eylemler[0]);
  const [d, setD] = useState<FormDegerleri>(() => baslangic(kart));
  const [hata, setHata] = useState<string | null>(null);
  if (eylem === undefined) return null;
  const toplam = toplamKurus(kart);
  const para = paraEtiketi(kart);
  const ata = (a: Partial<FormDegerleri>) => { setD((o) => ({ ...o, ...a })); setHata(null); };
  const alan = (ad: string) => `${kimlik}-${ad}`;
  const bp = yuzdeBazPuani(d.yuzde);
  // Ödeme günü bugünse karşılık canlı; kesin değer onay diyaloğunda host'tan gelir.
  const tlKurus = tutarKurusu(d.tlTutar);
  const elleKur = d.kur.trim() === '' ? null : kurE4Cevir(d.kur);
  const kartKuru = kart.veri.tur === 'tahsilat' ? kart.veri.kur : undefined;
  const kurE4 = elleKur ?? (d.kur.trim() === '' ? kartKuru?.kurE4 ?? null : null);
  const karsilik = eylem === 'showcase_odendi' && d.tarih === bugunGunu() && tlKurus !== null && kurE4 !== null
    ? { kurus: karsilikKurus(tlKurus, kurE4), ek: elleKur === null && kartKuru !== undefined ? ` · ${kurDayanagiMetni(kartKuru)}` : '' } : null;
  const bolunmus = eylem === 'showcase_bol' && d.bolKip === 'yuzde' && bp !== null && toplam !== null ? yuzdeyleBol(toplam.kurus, bp) : null;

  function gonderForm(e: React.FormEvent) {
    e.preventDefault();
    const s = girdiOlustur(eylem as BakimEylemi, d, toplam?.kurus ?? null, toplam?.para ?? null);
    if (s.ok) gonder(s.girdi); else setHata(s.hata);
  }
  const tutarAlani = (ad: string, etiket: string) => (
    <label htmlFor={alan(ad)}>{etiket}
      <input id={alan(ad)} inputMode="decimal" autoComplete="off" value={ad === 'ilk' ? d.ilk : d.tutar}
        onChange={(e) => ata(ad === 'ilk' ? { ilk: e.target.value } : { tutar: e.target.value })} /></label>
  );
  // Bakım satırının birimi tutarla birlikte gider (ör. 100 $); düzeltmede boş seçim birimi değiştirmez.
  const paraAlani = (yeni: boolean) => (
    <label htmlFor={alan('para')}>{yeni ? 'Para birimi' : 'Para birimi (boşsa değişmez)'}
      <select id={alan('para')} value={yeni ? d.paraBirimi || 'TRY' : d.paraBirimi} onChange={(e) => ata({ paraBirimi: e.target.value })}>
        {!yeni && <option value="">Değişmez</option>}<option value="TRY">TL</option><option value="USD">USD</option><option value="EUR">EUR</option></select></label>
  );
  const tarihAlani = (ad: Exclude<keyof FormDegerleri, 'dovizOlarak'>, etiket: string) => (
    <label htmlFor={alan(ad)}>{etiket}
      <input id={alan(ad)} type="date" value={d[ad]} onChange={(e) => ata({ [ad]: e.target.value })} /></label>
  );
  return (
    <form className="oneri-girdi" onSubmit={gonderForm} noValidate>
      {eylemler.length > 1 && (
        <fieldset><legend>Eylem</legend>
          {eylemler.map((x) => (
            <label key={x}><input type="radio" name={alan('eylem')} checked={eylem === x} onChange={() => { setEylem(x); setHata(null); }} /> {EYLEM_ETIKETLERI[x]}</label>
          ))}
        </fieldset>
      )}
      {(eylem === 'showcase_bakim_satiri') && <>{tarihAlani('kok', 'Bakım kök tarihi')}{tutarAlani('tutar', 'Yıllık tutar')}{paraAlani(true)}{tarihAlani('dahilBitis', 'Bakıma dahil bitiş (isteğe bağlı)')}</>}
      {eylem === 'showcase_erteleme' && <>{tarihAlani('bitis', 'Hatırlatma tarihi')}
        <label htmlFor={alan('gerekce')}>Not<textarea id={alan('gerekce')} rows={2} maxLength={500} value={d.gerekce} onChange={(e) => ata({ gerekce: e.target.value })} /></label></>}
      {eylem === 'showcase_bakim_duzelt' && <>{tutarAlani('tutar', `Yıllık tutar (${d.paraBirimi === '' ? para : d.paraBirimi}, boşsa değişmez)`)}{paraAlani(false)}{tarihAlani('kok', 'Kök tarihi (boşsa değişmez)')}
        {tarihAlani('dahilBitis', 'Bakıma dahil bitiş (isteğe bağlı, kökle; eski akışla ödenmiş dönem)')}</>}
      {(eylem === 'fiyat_onayi' || eylem === 'showcase_bakim_alacagi') && tutarAlani('tutar', `Tutar (${para})`)}
      {eylem === 'showcase_odendi' && <>{tarihAlani('tarih', 'Ödeme tarihi')}
        <label htmlFor={alan('dekont')}>Dekont (isteğe bağlı)<input id={alan('dekont')} maxLength={120} value={d.dekont} onChange={(e) => ata({ dekont: e.target.value })} /></label>
        {tlTahsilatGerekli(toplam?.para ?? null) && toplam !== null && <>
          <label><input type="checkbox" checked={d.dovizOlarak} onChange={(e) => ata({ dovizOlarak: e.target.checked })} /> {toplam.para === 'USD' ? 'Dolar' : toplam.para} olarak alındı</label>
          {!d.dovizOlarak && <>
            <label htmlFor={alan('tl')}>Alınan TL<input id={alan('tl')} inputMode="decimal" autoComplete="off" value={d.tlTutar} onChange={(e) => ata({ tlTutar: e.target.value })} /></label>
            <label htmlFor={alan('kur')}>Kur (boşsa TCMB)<input id={alan('kur')} inputMode="decimal" autoComplete="off" aria-describedby={alan('kur-not')} value={d.kur} onChange={(e) => ata({ kur: e.target.value })} /></label>
            <p id={alan('kur-not')} className="t-meta">Boş: ödeme gününden önceki son TCMB döviz satış kuru. Dolu: elle girilen kur.</p>
            {karsilik !== null && <p className="t-meta" role="status">Karşılık {paraMetni(karsilik.kurus, toplam.para)} (alacak {paraMetni(toplam.kurus, toplam.para)}){karsilik.ek}</p>}
          </>}
        </>}</>}
      {eylem === 'showcase_bol' && <>
        <fieldset><legend>Bölme biçimi</legend>
          <label><input type="radio" name={alan('kip')} checked={d.bolKip === 'kurus'} onChange={() => ata({ bolKip: 'kurus' })} /> Tutar</label>
          <label><input type="radio" name={alan('kip')} checked={d.bolKip === 'yuzde'} onChange={() => ata({ bolKip: 'yuzde' })} /> Yüzde</label></fieldset>
        {d.bolKip === 'kurus' ? tutarAlani('ilk', `İlk parça (${para})`) : (
          <label htmlFor={alan('yuzde')}>İlk parça (%)<input id={alan('yuzde')} inputMode="decimal" autoComplete="off" value={d.yuzde} onChange={(e) => ata({ yuzde: e.target.value })} /></label>)}
        {bolunmus !== null && toplam !== null && <p className="t-meta" role="status">İlk parça {paraMetni(bolunmus.ilk, toplam.para)}, kalan {paraMetni(bolunmus.kalan, toplam.para)} (yuvarlama farkı kalana).</p>}
      </>}
      {hata !== null && <p role="alert">{hata}</p>}
      <button type="submit" disabled={mesgul}>{EYLEM_ETIKETLERI[eylem]}</button>
    </form>
  );
}
