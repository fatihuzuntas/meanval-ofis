// Müşterinin yalnız Ofis'te tutulan bilgisi: sitede backend/panel var mı (bakım tarifesi 100 $ / 200 $ seçimi) ve
// hizmeti kimin ödeyeceği (ör. üçüncü kişi). Showcase'e yazılmaz; ödeyecek etiketi yalnız hatırlatma içindir.
import { useEffect, useState } from 'react';
import { hizmetTuruEtiketi, MusteriYerelSonucuSemasi, ODEYECEK_AZAMI, type MusteriHizmetSatiri, type MusteriYerelKaydetParams } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';

const BACKEND_ETIKETLERI = { bilinmiyor: 'Bilinmiyor', var: 'Var', yok: 'Yok' } as const;

export function YerelBilgi({ musteriId, hizmetler, aktif }: { musteriId: string; hizmetler: readonly MusteriHizmetSatiri[]; aktif: boolean }) {
  const { istemci, kayitModu } = useOfis();
  const { veri, yenile } = useVeri(() => istemci.cagir('musteri.yerel', { musteriId }, MusteriYerelSonucuSemasi), `musteri-yerel-${musteriId}`, aktif && !kayitModu, musteriId);
  const [taslak, setTaslak] = useState<Record<string, string>>({});
  const [mesgul, setMesgul] = useState(false); const [hata, setHata] = useState<string | null>(null);
  useEffect(() => { setTaslak(Object.fromEntries((veri?.odeyecekler ?? []).map((o) => [o.hizmetId, o.etiket]))); }, [veri]);
  async function kaydet(p: MusteriYerelKaydetParams) {
    setMesgul(true); setHata(null);
    const s = await istemci.cagir('musteri.yerelKaydet', p, MusteriYerelSonucuSemasi); setMesgul(false);
    if (s !== null && !s.ok) setHata(hataMetni(s)); else yenile();
  }
  if (veri === null || veri.gizli) return null;
  const etkin = hizmetler.filter((h) => h.aktif && !h.kaynaktaSilindi);
  return <section aria-label="Yerel bilgiler"><h3>Yerel bilgiler</h3>
    <label>Backend / panel <select value={veri.backend} disabled={mesgul} onChange={(e) => { const b = e.target.value; if (b === 'var' || b === 'yok' || b === 'bilinmiyor') void kaydet({ musteriId, backend: b }); }}>{Object.entries(BACKEND_ETIKETLERI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
    {veri.backendKaynagi === 'bag' && <p className="t-meta">Onaylı panel bağından.</p>}
    {etkin.length > 0 && <><h4>Ödeyecek (hatırlatma için)</h4><p className="t-meta">Üçüncü kişi öderse adını yaz; yenileme yaklaşınca sana hatırlatılır.</p>
      <ul>{etkin.map((h) => { const kayitli = veri.odeyecekler.find((o) => o.hizmetId === h.id)?.etiket ?? ''; const yeni = (taslak[h.id] ?? '').trim(); return <li key={h.id}>
        <label>{h.etiket ?? hizmetTuruEtiketi(h.tur)} · Ödeyecek <input maxLength={ODEYECEK_AZAMI} value={taslak[h.id] ?? ''} onChange={(e) => setTaslak({ ...taslak, [h.id]: e.target.value })} /></label>
        <button type="button" disabled={mesgul || yeni === kayitli} onClick={() => void kaydet({ musteriId, hizmetId: h.id, odeyecek: yeni === '' ? null : yeni })}>Kaydet</button></li>; })}</ul></>}
    {hata !== null && <p role="alert">{hata}</p>}
  </section>;
}
