import { useState, type FormEvent } from 'react';
import { MusteriBaglarSonucuSemasi, MusteriBagYazimSonucuSemasi, MusteriBagSilSonucuSemasi, type MusteriBagiTuru } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';

const TURLER: Record<MusteriBagiTuru, string> = { proje: 'Proje', repo: 'Repo', coolify_uygulama: 'Coolify uygulaması', klasor: 'Klasör', fqdn: 'Alan adı', panel: 'Panel' };
export function TeknikBaglar({ musteriId, aktif }: { musteriId: string; aktif: boolean }) {
  const { istemci, kayitModu } = useOfis();
  const [tur, setTur] = useState<MusteriBagiTuru>('proje');
  const [deger, setDeger] = useState('');
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const { veri, hata: listeHatasi, yenile } = useVeri(() => istemci.cagir('musteri.baglar', { musteriId }, MusteriBaglarSonucuSemasi), `baglar-${musteriId}`, aktif && !kayitModu, musteriId);
  async function ekle(e: FormEvent) {
    e.preventDefault(); setMesgul(true); setHata(null);
    const s = await istemci.cagir('musteri.bagEkle', { musteriId, tur, deger }, MusteriBagYazimSonucuSemasi);
    setMesgul(false); if (s === null) return;
    if (!s.ok) { setHata(hataMetni(s)); return; } setDeger(''); yenile();
  }
  async function karar(bagId: number, eylem: 'onayli' | 'red' | 'sil') {
    setMesgul(true); setHata(null);
    const s = eylem === 'sil' ? await istemci.cagir('musteri.bagSil', { bagId }, MusteriBagSilSonucuSemasi) : await istemci.cagir('musteri.bagKarar', { bagId, karar: eylem }, MusteriBagYazimSonucuSemasi);
    setMesgul(false); if (s === null) return; if (!s.ok) { setHata(hataMetni(s)); return; } yenile();
  }
  return <section><h3>Teknik bağlar</h3>{kayitModu || veri?.gizli ? <p>Kayıt modunda gizli</p> : <>
    {(hata ?? listeHatasi) !== null && <p role="alert">{hata ?? listeHatasi}</p>}
    <form onSubmit={ekle} className="satir-dugmeler"><label>Tür <select value={tur} onChange={(e) => setTur(e.target.value as MusteriBagiTuru)}>{Object.entries(TURLER).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>Değer <input value={deger} onChange={(e) => setDeger(e.target.value)} required maxLength={1024} /></label><button disabled={mesgul}>Ekle</button></form>
    {veri?.baglar.length === 0 && <p>Teknik bağ yok.</p>}
    <ul>{veri?.baglar.map((b) => <li key={b.id}><strong>{TURLER[b.tur]}</strong> · {b.gosterim.ad ?? b.deger} · {b.durum}{b.gosterim.canliDurum && ` · ${b.gosterim.canliDurum}`}{b.gosterim.bitisGun && ` · ${b.gosterim.bitisGun}`}
      {b.durum === 'oneri' && <><button disabled={mesgul} onClick={() => void karar(b.id, 'onayli')}>Onayla</button><button disabled={mesgul} onClick={() => void karar(b.id, 'red')}>Reddet</button></>}
      <button disabled={mesgul} onClick={() => void karar(b.id, 'sil')}>Sil</button></li>)}</ul></>}</section>;
}
