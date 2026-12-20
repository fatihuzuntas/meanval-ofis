// Eski host şeridi (tur 4 bulgu 1): güncellemeden sonra eski detached host etkin koşu yüzünden yerinde
// kaldıysa kalıcı uyarı ve onaylı "Şimdi yeniden başlat". Etkin koşu varsa ikinci onayda uyarır.
import { useEffect, useState } from 'react';
import { Ikon } from '../tasarim/Ikon.js';
import '../ortak/serit.css';
import type { HostSurumDurumu } from '../../ortak/kopru.js';

type Adim = { tur: 'bos' } | { tur: 'onay' } | { tur: 'zorla'; etkinKosu: number | null };

function kosuMetni(n: number | null): string {
  return n === null ? 'Etkin koşu sayısı alınamadı' : `${n} etkin koşu var`;
}

export function HostSurumSeridi() {
  const [durum, setDurum] = useState<HostSurumDurumu>({ durum: 'guncel' });
  const [adim, setAdim] = useState<Adim>({ tur: 'bos' });
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);

  useEffect(() => window.ofis.hostSurumu?.(setDurum), []);
  useEffect(() => {
    if (durum.durum !== 'eski') setAdim({ tur: 'bos' });
  }, [durum.durum]);

  if (durum.durum === 'guncel') return null;
  if (durum.durum === 'yeniden_baslatiliyor') {
    return <p role="status" className="kserit"><span className="kserit-satir"><Ikon ad="dongu" />Host yeniden başlatılıyor…</span></p>;
  }

  const baslat = async (zorla: boolean): Promise<void> => {
    const fn = window.ofis.hostYenidenBaslat;
    if (fn === undefined) return;
    setMesgul(true);
    setMesaj(null);
    try {
      const s = await fn(zorla);
      if (s.ok) setAdim({ tur: 'bos' });
      else if (s.kod === 'etkin_kosu') setAdim({ tur: 'zorla', etkinKosu: s.etkinKosu ?? null });
      else {
        setAdim({ tur: 'bos' });
        setMesaj(s.mesaj);
      }
    } finally {
      setMesgul(false);
    }
  };

  return (
    <div role="alert" className="kserit">
      <div className="kserit-satir">
        <Ikon ad="ucgen" />
        <span className="kserit-metin">
          <strong>Host eski sürüm — koşular bitince yeniden başlat.</strong>
          {durum.etkinKosu !== null && durum.etkinKosu > 0 && <> ({durum.etkinKosu} etkin koşu)</>}
          {adim.tur === 'onay' && <> Host yeniden başlatılsın mı? Bağlantı birkaç saniye kopar.</>}
          {adim.tur === 'zorla' && <> {kosuMetni(adim.etkinKosu)}; yeniden başlatma bunları keser (kesinti olarak kaydedilir).</>}
          {mesaj !== null && <> {mesaj}</>}
        </span>
        <span className="kserit-eylem">
          {adim.tur === 'bos' && (
            <button type="button" className="ikincil kucuk" onClick={() => setAdim({ tur: 'onay' })}>Şimdi yeniden başlat</button>
          )}
          {adim.tur === 'onay' && (
            <>
              <button type="button" className="kucuk" disabled={mesgul} onClick={() => void baslat(false)}>Evet, yeniden başlat</button>
              <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => setAdim({ tur: 'bos' })}>Vazgeç</button>
            </>
          )}
          {adim.tur === 'zorla' && (
            <>
              <button type="button" className="kucuk" disabled={mesgul} onClick={() => void baslat(true)}>Yine de yeniden başlat</button>
              <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => setAdim({ tur: 'bos' })}>Vazgeç</button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}
