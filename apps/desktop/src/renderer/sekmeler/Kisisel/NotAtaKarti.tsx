// "Çalışana ata" (v4 §27.5): açık kullanıcı eylemi. Hedef, alıcı ve gönderilecek birebir metin gösterilir;
// Onayla'ya basılana dek host'a yalnız önizleme gider (görev yok). Vazgeçmek hiçbir görev üretmez.
import { useId, useState } from 'react';
import {
  CalisanListeSonucuSemasi, NotAtaOnizlemeSemasi, NotAtaSonucuSemasi, ProjePanoSonucuSemasi,
  type NotAtaOnizleme,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';

const KIMLIK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

export function NotAtaKarti({ id, baslik, kapat, atandi }: { id: string; baslik: string; kapat(): void; atandi(gorevId: string): void }) {
  const { istemci } = useOfis();
  const pano = useVeri(() => istemci.cagir('proje.pano', {}, ProjePanoSonucuSemasi), 'not-ata-pano');
  const kadro = useVeri(() => istemci.cagir('calisan.liste', {}, CalisanListeSonucuSemasi), 'not-ata-calisan');
  const [calisan, setCalisan] = useState('');
  const [proje, setProje] = useState('');
  const [onizleme, setOnizleme] = useState<NotAtaOnizleme | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const calisanAlani = useId();
  const projeAlani = useId();
  const calisanlar = (kadro.veri?.calisanlar ?? []).filter((c) => c.tur !== 'yonetim');
  const gecerli = KIMLIK.test(calisan.trim()) && (proje === '' || KIMLIK.test(proje));
  const hedef = { id, calisanId: calisan.trim(), ...(proje === '' ? {} : { projeId: proje }) };

  async function onizle() {
    setMesgul(true);
    const s = await istemci.cagir('not.ataOnizle', hedef, NotAtaOnizlemeSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) { setHata(hataMetni(s)); return; }
    setHata(null);
    setOnizleme(s.veri);
  }

  async function onayla() {
    if (onizleme === null || mesgul) return;
    setMesgul(true);
    const s = await istemci.cagir('not.ata', { ...hedef, onizlemeHash: onizleme.onizlemeHash }, NotAtaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) { setHata(hataMetni(s)); setOnizleme(null); return; }
    atandi(s.veri.gorevId);
  }

  return (
    <section className="kart" role="region" aria-label={`${baslik} · Çalışana ata`}>
      <h4>Çalışana ata</h4>
      <div className="composer-satir">
        <label htmlFor={calisanAlani}>Çalışan kimliği:</label>
        {calisanlar.length > 0 ? (
          <select id={calisanAlani} name="calisanId" value={calisan} onChange={(e) => { setCalisan(e.target.value); setOnizleme(null); }}>
            <option value="">Çalışan seç</option>
            {calisanlar.map((c) => (
              <option key={c.id} value={c.id}>{c.takmaAd} ({c.id} · {c.saglayici})</option>
            ))}
          </select>
        ) : (
          <input id={calisanAlani} name="calisanId" value={calisan} onChange={(e) => { setCalisan(e.target.value); setOnizleme(null); }} />
        )}
        <label htmlFor={projeAlani}>Proje:</label>
        <select id={projeAlani} name="projeId" value={proje} onChange={(e) => { setProje(e.target.value); setOnizleme(null); }}>
          <option value="">Seçilmedi</option>
          {(pano.veri?.projeler ?? []).map((p) => <option key={p.id} value={p.id}>{p.ad}</option>)}
        </select>
      </div>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {onizleme === null ? (
        <div className="satir-dugmeler">
          <button type="button" disabled={!gecerli || mesgul} onClick={() => void onizle()}>Önizle</button>
          <button type="button" className="ikincil" onClick={kapat}>Vazgeç</button>
        </div>
      ) : (
        <div role="group" aria-label="Gönderilecek metin">
          <p>Hedef: <strong>{onizleme.calisanId}</strong>{onizleme.projeId !== null && <> · proje <strong>{onizleme.projeId}</strong></>}</p>
          <p className="ipucu">Gönderilecek metin (birebir):</p>
          <pre>{onizleme.metin.deger}</pre>
          <p className="ipucu">{onizleme.uyari}</p>
          <div className="satir-dugmeler">
            <button type="button" disabled={mesgul} onClick={() => void onayla()}>Onayla ve ata</button>
            <button type="button" className="ikincil" onClick={kapat}>Vazgeç</button>
          </div>
        </div>
      )}
    </section>
  );
}
