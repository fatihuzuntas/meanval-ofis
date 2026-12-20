import { useRef, useState } from 'react';
import { EkIsKapsamSonucuSemasi, EkIsKartAcSonucuSemasi, FIYAT_KALEMLERI, MusteriDetaySonucuSemasi, MusteriListeSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { KalemListesi, yeniKalem, type Kalem } from './KalemListesi.js';
import { SiteIsiFormu } from './SiteIsiFormu.js';

type Props = { onayAc: (id: number) => void; tarifeAc: () => void };
/** İş türü seçici: mevcut müşteriye ek iş ya da yeni site. */
export function EkIsModu(p: Props) {
  const { kayitModu } = useOfis(); const [tur, setTur] = useState<'ek' | 'site'>('ek');
  if (kayitModu) return <p role="status">Kayıt modunda gizli</p>;
  return <><fieldset><legend>İş türü</legend><label><input type="radio" name="is-turu" checked={tur === 'ek'} onChange={() => setTur('ek')} /> Ek iş</label><label><input type="radio" name="is-turu" checked={tur === 'site'} onChange={() => setTur('site')} /> Yeni site</label></fieldset>{tur === 'ek' ? <EkIsFormu {...p} /> : <SiteIsiFormu {...p} />}</>;
}

function EkIsFormu({ onayAc, tarifeAc }: Props) {
  const { istemci, kayitModu } = useOfis(); const [musteriId, setMusteriId] = useState(''); const [ust, setUst] = useState('');
  const [metin, setMetin] = useState(''); const [form, setForm] = useState(false); const [kaynak, setKaynak] = useState<'form' | 'model'>('form');
  const [kalemler, setKalemler] = useState<Kalem[]>([yeniKalem()]); const [sorular, setSorular] = useState<string[]>([]);
  const [mesaj, setMesaj] = useState(''); const [acil, setAcil] = useState(false); const [mesgul, setMesgul] = useState(false); const [kalibrasyon, setKalibrasyon] = useState(false);
  const liste = useVeri(() => istemci.cagir('musteri.liste', { kapsam: 'etkin' }, MusteriListeSonucuSemasi), 'ekis-musteriler', !kayitModu);
  // Geç dönen kapsam yalnız isteği başlatan müşteri hâlâ seçiliyse yazılır (başka müşterinin kartına taşınmasın).
  const secili = useRef(''); secili.current = musteriId;
  function musteriSec(id: string) { setMusteriId(id); setUst(''); setForm(false); setKaynak('form'); setKalemler([yeniKalem()]); setSorular([]); setMesaj(''); setAcil(false); setKalibrasyon(false); }
  const detay = useVeri(() => istemci.cagir('musteri.detay', { musteriId }, MusteriDetaySonucuSemasi), `ekis-musteri-${musteriId}`, !kayitModu && !!musteriId, musteriId);
  async function cikar() {
    const hedef = musteriId; setMesgul(true); setMesaj(''); const s = await istemci.cagir('ekIs.kapsam', { musteriId: hedef, metin }, EkIsKapsamSonucuSemasi); setMesgul(false);
    if (!s || secili.current !== hedef) return; if (!s.ok) return setMesaj(hataMetni(s));
    if (s.veri.tur === 'form') { setForm(true); setKaynak('form'); setMesaj(s.veri.neden === 'sizinti' ? 'Metinde gizlenemeyen bir ad ya da rakam var; kapsam modele gönderilmedi, formu kullan.' : 'Kapsam çıkarılamadı; formu kullan.'); return; }
    setKalemler(s.veri.kalemler.map((k) => ({ kalem: k.kalem, adet: k.adet, karmasiklik: k.karmasiklik })));
    setSorular([...s.veri.sorular, ...s.veri.kalemler.filter((k) => k.bakimKapsaminda).map((k) => `${FIYAT_KALEMLERI[k.kalem].etiket}: bakım kapsamında`)]); setForm(true); setKaynak('model');
  }
  async function kartAc() {
    setMesgul(true); setMesaj(''); setKalibrasyon(false);
    const s = await istemci.cagir('ekIs.kartAc', { musteriId, ustTeklifId: ust || null, kaynak, kalemler, acil }, EkIsKartAcSonucuSemasi); setMesgul(false);
    if (!s) return; if (!s.ok) return setMesaj(hataMetni(s));
    if (s.veri.tur === 'kart') return onayAc(s.veri.oneriId);
    if (s.veri.tur === 'kalibrasyon_gerekli') { setKalibrasyon(true); return setMesaj('Önce kalibrasyon gerekli.'); }
    if (s.veri.tur === 'bakim_kapsaminda') return setMesaj(`Bakım kapsamında: ${s.veri.maddeler.map((m) => FIYAT_KALEMLERI[m.kalem].etiket).join(', ')}`);
    setMesaj(`Efor bandı gerekli: ${s.veri.satirlar.map((i) => i + 1).join(', ')}`);
  }
  if (kayitModu) return <p role="status">Kayıt modunda gizli</p>;
  return <section><h2>Ek iş</h2><label>Müşteri <select value={musteriId} onChange={(e) => musteriSec(e.target.value)}><option value="">Seç</option>{liste.veri?.musteriler.map((m) => <option key={m.id} value={m.id}>{m.ad}</option>)}</select></label>
    <label>Üst teklif <select value={ust} onChange={(e) => setUst(e.target.value)}><option value="">Yok</option>{detay.veri?.teklifler.filter((t) => t.tur === 'ana' && t.durum === 'kabul' && !t.kaynaktaSilindi).map((t) => <option key={t.id} value={t.id}>{t.baslik}</option>)}</select></label>
    <label>İş açıklaması <textarea maxLength={4000} value={metin} onChange={(e) => setMetin(e.target.value)} /></label><p>Kayıtlı müşteri, proje ve repo adları, alan adı, iletişim bilgisi ve rakamlar modele gitmez; başka kişi ya da firma adı yazma.</p><button type="button" disabled={!musteriId || !metin.trim() || mesgul} onClick={() => void cikar()}>Kapsamı çıkar</button> <button type="button" onClick={() => { setForm(true); setKaynak('form'); }}>Formla gir</button>
    {mesaj && <p role="status">{mesaj}</p>}{kalibrasyon && <button type="button" onClick={tarifeAc}>Tarifeye git</button>}{sorular.map((s, i) => <p key={i}>{s}</p>)}
    {form && <><h3>Kalemler</h3><KalemListesi kalemler={kalemler} degisti={setKalemler} /><label><input type="checkbox" checked={acil} onChange={(e) => setAcil(e.target.checked)} /> Acil</label><button type="button" disabled={mesgul || !musteriId || kalemler.length === 0} onClick={() => void kartAc()}>Fiyat kartı aç</button></>}
  </section>;
}
