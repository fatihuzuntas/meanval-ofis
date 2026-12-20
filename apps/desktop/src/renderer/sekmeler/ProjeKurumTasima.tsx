// İş Kabul sonrası proje kurumu taşıma kartı (yalnız açık modda çizilir; kayıt modunda kurum adı yok).
import { useState } from 'react';
import { KurumYazimSonucuSemasi } from '@ofis/contracts';
import { useOfis } from '../durum/baglam.js';
import { sahneYenile } from '../durum/sahneGirdisi.js';
import { hataMetni } from '../durum/istemci.js';
import { kurumAdi } from '../ortak/kurumlar.js';

/**
 * Kusur 12 / SIR-03: Showcase kaydı Meanval kurumuna yazılır; proje sonra doğru kuruma `proje.kurumAta` ile
 * taşınır (host YAML'ı yorumları koruyarak günceller; Showcase projesi ve arşiv kurum reddedilir).
 */
export function ProjeKurumTasima({ projeId }: { projeId: string }) {
  const { istemci, kurumlar } = useOfis();
  const secenekler = kurumlar.filter((k) => k.id !== 'kisisel');
  const [hedef, setHedef] = useState('meanval');
  const [mevcut, setMevcut] = useState('meanval');
  const [mesgul, setMesgul] = useState(false);
  const [mesaj, setMesaj] = useState<{ tur: 'basari' | 'hata'; metin: string } | null>(null);

  async function tasi() {
    if (mesgul || hedef === mevcut) return;
    setMesgul(true);
    const s = await istemci.cagir('proje.kurumAta', { projeId, kurumId: hedef }, KurumYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setMesaj({ tur: 'hata', metin: hataMetni(s) });
      return;
    }
    setMevcut(hedef);
    // Bulgu 11: kurum rengi açık sahneye yansısın (YAML izleyicisi yükledikten sonra da yeniden çekilir).
    sahneYenile();
    setMesaj({ tur: 'basari', metin: `Proje ${kurumAdi(kurumlar, hedef)} kurumuna taşındı.` });
  }

  return (
    <section className="kart" aria-label="Proje kurumu">
      <h3>Proje kurumu</h3>
      <p className="ipucu">CRM kaydı Meanval'dadır; iş başka kurumunsa projeyi taşıyın.</p>
      <label htmlFor="is-kabul-kurum">Projenin kurumu</label>
      <select id="is-kabul-kurum" value={hedef} disabled={mesgul} onChange={(e) => { setHedef(e.target.value); setMesaj(null); }}>
        {secenekler.map((k) => <option key={k.id} value={k.id}>{k.ad}</option>)}
      </select>
      <button type="button" disabled={mesgul || hedef === mevcut} onClick={() => void tasi()}>Kuruma taşı</button>
      {mesaj !== null && <p role={mesaj.tur === 'hata' ? 'alert' : 'status'} className={mesaj.tur}>{mesaj.metin}</p>}
    </section>
  );
}
