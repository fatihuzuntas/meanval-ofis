// Yeni site işi: müşteri (isteğe bağlı), iş adı, backend ve isteğe bağlı kalemler → `siteIsi.kartAc` → Onay kutusu.
// Model çağrısı yok; öneri kalibrasyondaki bant içinde kalır, bedeli kullanıcı kartta girer. Showcase'e yazım yok.
import { useState } from 'react';
import { MusteriListeSonucuSemasi, MusteriYerelSonucuSemasi, SiteIsiKartAcSonucuSemasi, type SiteBackend } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { KalemListesi, type Kalem } from './KalemListesi.js';

export function SiteIsiFormu({ onayAc, tarifeAc }: { onayAc: (id: number) => void; tarifeAc: () => void }) {
  const { istemci, kayitModu } = useOfis();
  const [musteriId, setMusteriId] = useState(''); const [etiket, setEtiket] = useState(''); const [backend, setBackend] = useState<SiteBackend | ''>('');
  const [kalemler, setKalemler] = useState<Kalem[]>([]); const [mesaj, setMesaj] = useState(''); const [mesgul, setMesgul] = useState(false); const [kalibrasyon, setKalibrasyon] = useState(false);
  const liste = useVeri(() => istemci.cagir('musteri.liste', { kapsam: 'etkin' }, MusteriListeSonucuSemasi), 'siteisi-musteriler', !kayitModu);
  async function musteriSec(id: string) {
    setMusteriId(id); setBackend('');
    if (!id) return;
    // Müşterinin yerel backend bilgisi biliniyorsa ön seçilir; kullanıcı değiştirebilir.
    const s = await istemci.cagir('musteri.yerel', { musteriId: id }, MusteriYerelSonucuSemasi);
    if (s?.ok && (s.veri.backend === 'var' || s.veri.backend === 'yok')) { const b = s.veri.backend; setBackend((o) => (o === '' ? b : o)); }
  }
  async function kartAc() {
    if (backend === '') return;
    setMesgul(true); setMesaj(''); setKalibrasyon(false);
    const s = await istemci.cagir('siteIsi.kartAc', { musteriId: musteriId || null, etiket: etiket.trim(), backend, kaynak: 'form', kalemler }, SiteIsiKartAcSonucuSemasi); setMesgul(false);
    if (!s) return; if (!s.ok) return setMesaj(hataMetni(s));
    if (s.veri.tur === 'kart') return onayAc(s.veri.oneriId);
    setKalibrasyon(true); setMesaj('Önce kalibrasyon gerekli (site bantları).');
  }
  if (kayitModu) return <p role="status">Kayıt modunda gizli</p>;
  return <section aria-label="Yeni site"><h2>Yeni site</h2>
    <label>Müşteri (isteğe bağlı) <select value={musteriId} onChange={(e) => void musteriSec(e.target.value)}><option value="">Yeni müşteri / seçme</option>{liste.veri?.musteriler.map((m) => <option key={m.id} value={m.id}>{m.ad}</option>)}</select></label>
    <label>İş adı <input maxLength={200} value={etiket} onChange={(e) => setEtiket(e.target.value)} /></label>
    <fieldset><legend>Backend / panel</legend><label><input type="radio" name="site-backend" checked={backend === 'yok'} onChange={() => setBackend('yok')} /> Yok</label><label><input type="radio" name="site-backend" checked={backend === 'var'} onChange={() => setBackend('var')} /> Var</label></fieldset>
    <h3>Kalemler (isteğe bağlı)</h3><p>Kalem yoksa öneri bandın ortasıdır; kalemler varsa efor × saatlik ücret banda kırpılır.</p>
    <KalemListesi kalemler={kalemler} degisti={setKalemler} />
    {mesaj && <p role="status">{mesaj}</p>}{kalibrasyon && <button type="button" onClick={tarifeAc}>Tarifeye git</button>}
    <button type="button" disabled={mesgul || !etiket.trim() || backend === ''} onClick={() => void kartAc()}>Site fiyat kartı aç</button>
  </section>;
}
