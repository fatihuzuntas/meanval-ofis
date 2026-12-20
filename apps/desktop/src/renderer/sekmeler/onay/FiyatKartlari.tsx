import { useState } from 'react';
import { DuzeltmeEtiketiSemasi, FIYAT_KALEMLERI, type FiyatKartVerisi, type OneriGirdisi, type SiteFiyatDayanagi, type SiteFiyatVerisi } from '@ofis/contracts';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { paraMetni } from '../../ortak/bicim.js';
import { SiteKartFormu } from './SiteKartFormu.js';
import { FaturaliKutusu } from './FaturaliKutusu.js';
import { kurusMetni, tutarKurusu } from './onayMantik.js';

/** Fiyat kartları ve yerel yeni site fiyat kartı. */
export type FiyatKartiVerisi = FiyatKartVerisi | SiteFiyatVerisi;

const SITE_DAYANAK_ETIKETLERI: Readonly<Record<SiteFiyatDayanagi, string>> = {
  bant_ortasi: 'Bant ortası', efor: 'Efor × saatlik', bant_tabani: 'Bant tabanı', bant_tavani: 'Bant tavanı',
};
const saat = (dk: number | null): string => (dk === null ? '—' : `${(Math.round(dk / 6) / 10).toString().replace('.', ',')} sa`);

function SiteGovdesi({ v }: { v: SiteFiyatVerisi }) {
  return <><p>{v.etiket} · Backend {v.backend === 'var' ? 'var' : 'yok'}</p>
    <p>Bant: {paraMetni(v.bantAltKurus, v.paraBirimi)} – {paraMetni(v.bantUstKurus, v.paraBirimi)} · Önerilen: <strong>{paraMetni(v.onerilenKurus, v.paraBirimi)}</strong> · <DurumRozeti ton="durgun" etiket={SITE_DAYANAK_ETIKETLERI[v.dayanak]} kucuk /></p>
    <p>Saatlik {paraMetni(v.saatlikKurus, v.paraBirimi)} · Efor {saat(v.eforAltDk)} – {saat(v.eforUstDk)}{v.eforKurus !== null && ` · Ham efor ${paraMetni(v.eforKurus, v.paraBirimi)}`} · Katalog {v.katalogSurumu}</p>
    {v.dayanak === 'bant_tavani' && <p role="status">Kapsam bandı aşıyor; bedeli ve kapsamı gözden geçir.</p>}
    {v.eksikEforSatirlari.length > 0 && <p>Efor bandı çözülemeyen satır: {v.eksikEforSatirlari.map((i) => i + 1).join(', ')}</p>}
    {v.satirlar.length > 0 && <ul>{v.satirlar.map((s, i) => <li key={i}>{FIYAT_KALEMLERI[s.kalem].etiket} × {s.adet} · {s.karmasiklik} · {s.eforBandi ?? 'efor yok'}{s.eforKurus !== null && ` · ${paraMetni(s.eforKurus, v.paraBirimi)}`}</li>)}</ul>}</>;
}

export function FiyatKartGovdesi({ veri: v }: { veri: FiyatKartiVerisi }) {
  if (v.tur === 'site_fiyati') return <SiteGovdesi v={v} />;
  if (v.tur === 'teklif_taksidi') return <p>Teklif bedeli: {paraMetni(v.toplamKurus, v.paraBirimi)}</p>;
  if (v.tur === 'katalog_guncelleme') return <><p>Katalog sürümü {v.surum} · {v.ay}</p><ul>{v.hucreler.map((h) => <li key={`${h.kalem}-${h.karmasiklik}`}>{FIYAT_KALEMLERI[h.kalem].etiket} · {h.karmasiklik}: {h.mevcutKurus === null ? '—' : kurusMetni(h.mevcutKurus)} → {kurusMetni(h.oneriKurus)} · {h.ornekAdedi} örnek</li>)}</ul></>;
  return <><p>Önerilen: <strong>{paraMetni(v.onerilenKurus, v.paraBirimi)}</strong> · Aralık: {paraMetni(v.altKurus, v.paraBirimi)} – {paraMetni(v.ustKurus, v.paraBirimi)}</p>
    <p>Katalog {v.katalogSurumu} · {v.emsalAdedi} emsal · <DurumRozeti ton="durgun" etiket={v.dayanak} kucuk />{v.asgariUygulandi && ' · Asgari bedel uygulandı'}</p>
    {v.dayanak === 'yalniz_efor' && <p>Kapsamı netleştir.</p>}
    <ul>{v.satirlar.map((s, i) => <li key={i}>{FIYAT_KALEMLERI[s.kalem].etiket} × {s.adet} · {s.karmasiklik} · {paraMetni(s.satirKurus, v.paraBirimi)} · {s.dayanak} · {s.emsalAdedi} emsal{s.emsalMedyaniKurus !== null && ` (medyan ${paraMetni(s.emsalMedyaniKurus, v.paraBirimi)})`}</li>)}</ul>
    {v.aciliyetKurus !== null && <p>Aciliyet: {paraMetni(v.aciliyetKurus, v.paraBirimi)}</p>}</>;
}

type FormProps = { mesgul: boolean; gonder: (g: OneriGirdisi) => void };

/** Site kartı müşteri kapsamıyla (ana teklif) ayrı formdadır; diğer fiyat kartları aşağıdaki formu kullanır. */
export function FiyatKartFormu({ veri, mesgul, gonder, musteriId = null, musteriAdi = null }: { veri: FiyatKartiVerisi; musteriId?: string | null; musteriAdi?: string | null } & FormProps) {
  return veri.tur === 'site_fiyati'
    ? <SiteKartFormu veri={veri} mesgul={mesgul} gonder={gonder} musteriId={musteriId} musteriAdi={musteriAdi} />
    : <GenelKartFormu veri={veri} mesgul={mesgul} gonder={gonder} />;
}

function GenelKartFormu({ veri: v, mesgul, gonder }: { veri: Exclude<FiyatKartiVerisi, SiteFiyatVerisi> } & FormProps) {
  const [tutar, setTutar] = useState('');
  const [duzelt, setDuzelt] = useState(false);
  const [etiket, setEtiket] = useState('');
  const [baslik, setBaslik] = useState('');
  const [gecerlilik, setGecerlilik] = useState('');
  const [faturali, setFaturali] = useState(false);
  const [satirlar, setSatirlar] = useState([{ tutar: '', vade: '' }]);
  const [hata, setHata] = useState('');
  function hazirla() {
    setHata('');
    if (v.tur === 'katalog_guncelleme') return gonder({ eylem: 'katalog_onayi' });
    if (v.tur === 'ek_is_fiyati') {
      const miktar = duzelt ? tutarKurusu(tutar) : v.onerilenKurus;
      const e = DuzeltmeEtiketiSemasi.safeParse(etiket);
      if (miktar === null || !baslik.trim() || (miktar !== v.onerilenKurus && !e.success)) return setHata('Başlık, geçerli bedel ve değişen bedel için düzeltme etiketi gerekli.');
      return gonder({ eylem: 'showcase_ek_is_teklifi', tutar: miktar, etiket: miktar === v.onerilenKurus ? null : e.success ? e.data : null, baslik: baslik.trim(), gecerlilik: gecerlilik || null, faturali });
    }
    const taksitler = satirlar.map((s) => ({ tutar: tutarKurusu(s.tutar), vade: s.vade }));
    if (taksitler.some((s) => s.tutar === null || !s.vade) || taksitler.reduce((a, s) => a + (s.tutar ?? 0), 0) !== v.toplamKurus) return setHata('Taksitlerin tutar ve vadelerini gir; toplam teklif bedeline eşit olmalı.');
    gonder({ eylem: 'showcase_taksit', taksitler: taksitler.map((s) => ({ tutar: s.tutar ?? 0, vade: s.vade })) });
  }
  return <div>{v.tur === 'ek_is_fiyati' && <><label>Başlık <input value={baslik} maxLength={300} onChange={(e) => setBaslik(e.target.value)} /></label><label>Geçerlilik <input type="date" value={gecerlilik} onChange={(e) => setGecerlilik(e.target.value)} /></label><label><input type="checkbox" checked={duzelt} onChange={(e) => setDuzelt(e.target.checked)} /> Bedeli düzelt</label>{duzelt && <><label>Bedel <input inputMode="decimal" value={tutar} onChange={(e) => setTutar(e.target.value)} /></label><label>Düzeltme etiketi <select value={etiket} onChange={(e) => setEtiket(e.target.value)}><option value="">Seç</option>{DuzeltmeEtiketiSemasi.options.map((e) => <option key={e} value={e}>{e}</option>)}</select></label></>}<FaturaliKutusu faturali={faturali} setFaturali={setFaturali} net={duzelt ? tutarKurusu(tutar) : v.onerilenKurus} bp={v.kdvOraniBp} para={v.paraBirimi} /></>}
    {v.tur === 'teklif_taksidi' && <><p>Toplam: {paraMetni(satirlar.reduce((a, s) => a + (tutarKurusu(s.tutar) ?? 0), 0), v.paraBirimi)} / {paraMetni(v.toplamKurus, v.paraBirimi)}</p>{satirlar.map((s, i) => <div key={i}><label>Tutar <input inputMode="decimal" value={s.tutar} onChange={(e) => setSatirlar(satirlar.map((x, j) => j === i ? { ...x, tutar: e.target.value } : x))} /></label><label>Vade <input type="date" value={s.vade} onChange={(e) => setSatirlar(satirlar.map((x, j) => j === i ? { ...x, vade: e.target.value } : x))} /></label><button type="button" disabled={satirlar.length === 1} onClick={() => setSatirlar(satirlar.filter((_, j) => j !== i))}>Sil</button></div>)}<button type="button" disabled={satirlar.length >= 36} onClick={() => setSatirlar([...satirlar, { tutar: '', vade: '' }])}>Taksit ekle</button></>}
    {hata && <p role="alert">{hata}</p>}<button type="button" disabled={mesgul} onClick={hazirla}>Önizle</button></div>;
}
