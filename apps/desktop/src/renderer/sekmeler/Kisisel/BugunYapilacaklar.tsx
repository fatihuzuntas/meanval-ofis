// Yerel ve Google yapılacakları; modül kapalı ya da kasa
// kilitliyse bölüm sessizce düşer (neden Notlar ve Takvim bölümünde gösterilir).
// Yerel satır buradan tamamlanır, tek satırlık formla bugüne yapılacak eklenir; Google satırı salt okunur.
import { useRef, useState, type FormEvent } from 'react';
import { NotListeSonucuSemasi, NotYazimSonucuSemasi, type NotOgesi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni, type Sonuc } from '../../durum/istemci.js';
import { istanbulGunu, KASA_KILITLI } from './takvimGosterim.js';
import { gecikmeEtiketi, gunBasligi, istanbulSaati, saatiGectiMi, sonrakiGun, yaklasanGunler } from './bugunYapilacakMantik.js';

export function BugunYapilacaklar({ aktif, simdi }: { aktif: boolean; simdi: number }) {
  const { istemci } = useOfis();
  const liste = useVeri(() => istemci.cagir('not.liste', { durum: 'acik' }, NotListeSonucuSemasi), 'kisisel-bugun-not', aktif);
  const [hata, setHata] = useState<string | null>(null);
  const [suren, setSuren] = useState<ReadonlySet<string>>(new Set());
  const kilit = useRef(new Set<string>());
  const [baslik, setBaslik] = useState('');
  const [saat, setSaat] = useState('');
  const [ekleniyor, setEkleniyor] = useState(false);
  if (liste.hataKodu === 'notlar_kapali' || liste.hataKodu === KASA_KILITLI) return null;
  const gun = istanbulGunu(simdi);
  const simdiSaat = istanbulSaati(simdi);

  // Tamamla ve Yarına aynı kilit, revizyon ve hata yolunu paylaşır.
  async function islem(o: NotOgesi, yap: (revizyon: number) => Promise<Sonuc<ReturnType<typeof NotYazimSonucuSemasi.parse>> | null>) {
    if (o.revizyon === null || kilit.current.has(o.id)) return;
    kilit.current.add(o.id);
    setSuren(new Set(kilit.current));
    try {
      const s = await yap(o.revizyon);
      if (s === null) return;
      setHata(s.ok ? null : hataMetni(s));
      liste.yenile();
    } finally {
      kilit.current.delete(o.id);
      setSuren(new Set(kilit.current));
    }
  }

  const tamamla = (o: NotOgesi) => islem(o, (revizyon) => istemci.cagir('not.tamamla', { id: o.id, revizyon, tamam: true }, NotYazimSonucuSemasi));
  // Yalnız vade gider: maskeli metin ya da saat geri yazılmaz, kasadaki veri aynı kalır.
  // Gün yazma anında hesaplanır: gece yarısından sonraki ilk tike kadar eski `gun` bugüne yazardı.
  const yarina = (o: NotOgesi) => islem(o, (revizyon) => istemci.cagir('not.ertele', { id: o.id, revizyon, vade: sonrakiGun(istanbulGunu(Date.now())) }, NotYazimSonucuSemasi));

  // Ileri vadeli satırda Yarına yok: tarihi öne çekerdi.
  const dugmeler = (o: NotOgesi, yarinaVar = true) => o.kaynak === 'yerel' && o.revizyon !== null && (
    <> <span className="satir-dugmeler">
      <button type="button" className="ikincil kucuk" aria-label={`Tamamla: ${o.baslik.deger}`} disabled={suren.has(o.id)} onClick={() => void tamamla(o)}>Tamamla</button>
      {yarinaVar && <button type="button" className="ikincil kucuk" aria-label={`Yarına ertele: ${o.baslik.deger}`} disabled={suren.has(o.id)} onClick={() => void yarina(o)}>Yarına</button>}
    </span></>
  );

  async function ekle(e: FormEvent) {
    e.preventDefault();
    const b = baslik.trim();
    if (b === '' || ekleniyor) return;
    setEkleniyor(true);
    try {
      const s = await istemci.cagir('not.kaydet', { tur: 'yapilacak', sinif: 'ozel', baslik: b, vade: istanbulGunu(Date.now()), vadeSaati: saat === '' ? null : saat }, NotYazimSonucuSemasi);
      if (s === null) return;
      if (!s.ok) { setHata(hataMetni(s)); return; }
      setHata(null);
      setBaslik('');
      setSaat('');
      liste.yenile();
    } finally {
      setEkleniyor(false);
    }
  }

  const ogeler = (liste.veri?.ogeler ?? [])
    .filter((o) => (o.kaynak === 'yerel' || (o.rozet === 'google' || o.rozet === 'google_yedek')) && o.tur === 'yapilacak' && o.durum === 'acik'
      && (o.vade !== null ? o.vade <= gun : (o.rozet === 'google' || o.rozet === 'google_yedek')))
    .sort((a, b) => Number(a.kaynak === 'harici') - Number(b.kaynak === 'harici')
      || (a.vade ?? '9999').localeCompare(b.vade ?? '9999') || (a.vadeSaati ?? '').localeCompare(b.vadeSaati ?? ''));
  const gecenNotlar = (liste.veri?.ogeler ?? [])
    .filter((o) => o.kaynak === 'yerel' && o.tur === 'not' && o.durum === 'acik' && o.vade !== null && o.vadeSaati !== null
      && (o.vade < gun || saatiGectiMi(o, gun, simdiSaat)))
    .sort((a, b) => (a.vade ?? '').localeCompare(b.vade ?? '') || (a.vadeSaati ?? '').localeCompare(b.vadeSaati ?? ''));
  const yaklasan = yaklasanGunler(liste.veri?.ogeler ?? [], gun);
  // Yaklaşanlar ayrı bölüm: Bugün bölümüne yarınki iş sızmaz.
  return (
    <>
    <section className="kart" aria-label="Bugünkü yapılacaklar">
      <h3>Bugünkü yapılacaklar</h3>
      {liste.hata !== null && <p role="alert" className="hata">{liste.hata}</p>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {liste.veri === null && liste.hata === null && <p className="ipucu" role="status">Yapılacaklar yükleniyor…</p>}
      {liste.veri !== null && (ogeler.length === 0 ? <p className="ipucu">Bugün vadesi gelen yapılacak yok.</p> : (
        <ul>{ogeler.map((o) => (
          <li key={o.id}>
            {o.baslik.deger}{(o.rozet === 'google' || o.rozet === 'google_yedek') && <> <span className="rozet">Google</span></>}{(o.vadeSaati !== null || gecikmeEtiketi(o.vade, gun) !== null) && <span className="ipucu"> · {[gecikmeEtiketi(o.vade, gun), o.vadeSaati].filter((x) => x !== null).join(' ')}</span>}
            {o.vade !== null && o.vade < gun && <> <span className="rozet sari">Gecikti</span></>}
            {saatiGectiMi(o, gun, simdiSaat) && <> <span className="rozet sari">Saati geçti</span></>}
            {dugmeler(o)}
          </li>
        ))}</ul>
      ))}
      {gecenNotlar.length > 0 && (
        <>
          <h4>Saati geçen notlar</h4>
          <ul aria-label="Saati geçen notlar">{gecenNotlar.map((o) => (
            <li key={o.id}>
              {o.baslik.deger}<span className="ipucu"> · {o.vade !== null && o.vade < gun ? `${gunBasligi(o.vade)} ${o.vadeSaati}` : o.vadeSaati}</span> <span className="rozet sari">Saati geçti</span>
              {dugmeler(o)}
            </li>
          ))}</ul>
        </>
      )}
      {liste.veri !== null && (
        <form aria-label="Bugüne yapılacak ekle" className="satir-dugmeler" onSubmit={(e) => void ekle(e)}>
          <label>Bugüne ekle: <input value={baslik} maxLength={200} onChange={(e) => setBaslik(e.target.value)} /></label>
          <label>Saat (isteğe bağlı): <input type="time" value={saat} onChange={(e) => setSaat(e.target.value)} /></label>
          <button type="submit" className="ikincil kucuk" disabled={ekleniyor}>Ekle</button>
        </form>
      )}
    </section>
    {yaklasan.length > 0 && (
      <section className="kart" aria-label="Önümüzdeki 7 gün">
        <h3>Önümüzdeki 7 gün</h3>
        {yaklasan.map((g) => (
          <div key={g.gun}>
            <h4>{gunBasligi(g.gun)}</h4>
            <ul aria-label={`Yaklaşan: ${g.gun}`}>{g.ogeler.map((o) => (
              <li key={o.id}>
                {o.baslik.deger}{o.vadeSaati !== null && <span className="ipucu"> · {o.vadeSaati}</span>}
                {dugmeler(o, false)}
              </li>
            ))}</ul>
          </div>
        ))}
      </section>
    )}
    </>
  );
}
