import { useId, useState } from 'react';
import type { FaturaEylemi, FaturaKesimVerisi, FaturaTaslagiVerisi, FaturaTopluMuafVerisi, OneriGirdisi } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { BOS_FATURA_FORMU, FATURA_EYLEM_ETIKETLERI, faturaGirdisi, TOPLU_GEREKCE, type FaturaFormDegerleri } from './faturaMantik.js';
import { BELGE_TURU_ETIKETLERI } from '../finans/faturaGosterim.js';

export function FaturaFormu({ veri, mesgul, gonder }: { veri: FaturaTaslagiVerisi | FaturaKesimVerisi | FaturaTopluMuafVerisi; mesgul: boolean; gonder: (g: OneriGirdisi) => void }) {
  const id = useId();
  const [eylem, setEylem] = useState<FaturaEylemi>(veri.eylemler[0] ?? veri.eylem);
  const [d, setD] = useState<FaturaFormDegerleri>({ ...BOS_FATURA_FORMU, belgeTuru: veri.tur === 'fatura_kesim' ? veri.belgeTuru : 'e_arsiv', gerekce: veri.tur === 'fatura_toplu_muaf' ? TOPLU_GEREKCE : '' });
  const [hata, setHata] = useState<string | null>(null);
  const ata = (v: Partial<FaturaFormDegerleri>) => { setD((once) => ({ ...once, ...v })); setHata(null); };
  function gonderForm(e: React.FormEvent) { e.preventDefault(); const s = faturaGirdisi(eylem, d); if (s.ok) gonder(s.girdi); else setHata(s.hata); }
  const alan = (ad: 'belgeNo' | 'tarih' | 'ettn' | 'kdvOrani' | 'kdvTutar', etiket: string, type = 'text') => <label htmlFor={`${id}-${ad}`}>{etiket}<input id={`${id}-${ad}`} type={type} value={d[ad]} onChange={(e) => ata({ [ad]: e.target.value })} /></label>;
  return <form className="oneri-girdi" onSubmit={gonderForm} noValidate>
    {veri.eylemler.length > 1 && <fieldset><legend>Eylem</legend>{veri.eylemler.map((x) => <label key={x}><input type="radio" name={`${id}-eylem`} checked={eylem === x} onChange={() => { setEylem(x); setHata(null); }} /> {FATURA_EYLEM_ETIKETLERI[x]}</label>)}</fieldset>}
    {(eylem === 'showcase_fatura_taslak' || eylem === 'showcase_fatura_kesildi') && <label htmlFor={`${id}-tur`}>Belge türü<select id={`${id}-tur`} value={d.belgeTuru} onChange={(e) => { const tur = e.target.value; if (tur in BELGE_TURU_ETIKETLERI) ata({ belgeTuru: tur as FaturaFormDegerleri['belgeTuru'] }); }}>{Object.entries(BELGE_TURU_ETIKETLERI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
    {eylem === 'showcase_fatura_taslak' && veri.tur === 'fatura_taslagi' && <>{veri.birlesebilir.length > 0 && <fieldset><legend>Birleştirilecek alacaklar</legend>{veri.birlesebilir.map((o) => <label key={o.odemeId}><input type="checkbox" checked={d.ekOdemeIdleri.includes(o.odemeId)} onChange={(e) => ata({ ekOdemeIdleri: e.target.checked ? [...d.ekOdemeIdleri, o.odemeId] : d.ekOdemeIdleri.filter((x) => x !== o.odemeId) })} /> {o.aciklama} · {paraMetni(o.tutarKurus, veri.paraBirimi)} · {tarihMetni(o.vade)}</label>)}</fieldset>}<label htmlFor={`${id}-not`}>Not (isteğe bağlı)<textarea id={`${id}-not`} maxLength={500} value={d.not} onChange={(e) => ata({ not: e.target.value })} /></label></>}
    {eylem === 'showcase_fatura_kesildi' && <>{alan('belgeNo', 'Belge numarası')}{alan('tarih', 'Belge tarihi', 'date')}{alan('ettn', 'ETTN (isteğe bağlı)')}{alan('kdvOrani', 'KDV oranı % (isteğe bağlı)')}{alan('kdvTutar', 'KDV tutarı (isteğe bağlı)')}</>}
    {(eylem === 'showcase_fatura_gerekmez' || eylem === 'showcase_fatura_iptal' || eylem === 'showcase_fatura_toplu_gerekmez') && <label htmlFor={`${id}-gerekce`}>Gerekçe<textarea id={`${id}-gerekce`} maxLength={500} value={d.gerekce} onChange={(e) => ata({ gerekce: e.target.value })} /></label>}
    {hata !== null && <p role="alert">{hata}</p>}<button type="submit" disabled={mesgul}>{FATURA_EYLEM_ETIKETLERI[eylem]}</button>
  </form>;
}
