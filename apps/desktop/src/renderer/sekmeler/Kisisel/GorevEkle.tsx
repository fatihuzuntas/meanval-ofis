// "+ Görev" satırı: başlık, isteğe bağlı gün, birden çok Google görev kaynağı varsa liste seçimi. Enter ile ekler.
import { useId, useState, type FormEvent } from 'react';
import type { GorevYazimi } from './useGorevYazim.js';
import type { TakvimKaynagi } from './takvimGosterim.js';

export function GorevEkle({ kaynaklar, yazim }: { kaynaklar: readonly TakvimKaynagi[]; yazim: GorevYazimi }) {
  const id = useId();
  const [baslik, setBaslik] = useState('');
  const [gun, setGun] = useState('');
  const [kaynakId, setKaynakId] = useState('');
  if (kaynaklar.length === 0) return null;
  const secili = kaynaklar.find((k) => k.id === kaynakId) ?? kaynaklar[0]!;

  async function gonder(e: FormEvent) {
    e.preventDefault();
    const b = baslik.trim();
    if (b === '' || yazim.mesgul) return;
    const ok = await yazim.ekle({ kaynakId: secili.id, baslik: b, ...(gun === '' ? {} : { vadeGun: gun }) });
    if (ok) { setBaslik(''); setGun(''); }
  }
  return (
    <form className="satir-dugmeler" aria-label="Görev ekle" onSubmit={(e) => void gonder(e)}>
      <input id={`${id}-b`} type="text" value={baslik} maxLength={1024} placeholder="+ Görev" aria-label="Yeni görev başlığı"
        onChange={(e) => setBaslik(e.target.value)} />
      <input type="date" value={gun} aria-label="Yeni görev günü (isteğe bağlı)" onChange={(e) => setGun(e.target.value)} />
      {kaynaklar.length > 1 && (
        <select aria-label="Görev listesi" value={secili.id} onChange={(e) => setKaynakId(e.target.value)}>
          {kaynaklar.map((k) => <option key={k.id} value={k.id}>{k.ad.deger}</option>)}
        </select>
      )}
      <button type="submit" className="kucuk" disabled={yazim.mesgul || baslik.trim() === ''}>Ekle</button>
    </form>
  );
}
