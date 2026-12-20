// M13 compose port eşlemesi (plan §5.2): `docker compose ps` çıktısından servis → port, salt okuma.
import { useState } from 'react';
import { CalistirComposePortlariSonucuSemasi, type CalistirComposePortlariSonucu } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';

export function ComposePortlari({ procId }: { procId: string }) {
  const { istemci } = useOfis();
  const [sonuc, setSonuc] = useState<CalistirComposePortlariSonucu | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);

  async function oku() {
    setMesgul(true);
    setHata(null);
    try {
      const s = await istemci.cagir('calistir.composePortlari', { procId }, CalistirComposePortlariSonucuSemasi);
      if (s === null) return;
      if (s.ok) setSonuc(s.veri);
      else setHata(hataMetni(s));
    } finally {
      setMesgul(false);
    }
  }

  return (
    <div>
      <button type="button" className="ikincil" disabled={mesgul} onClick={() => void oku()}>Compose portları</button>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {sonuc?.durum === 'compose_degil' && <p className="ipucu">Bu süreç bir compose projesi değil.</p>}
      {sonuc?.durum === 'okunamadi' && <p className="ipucu">Compose portları okunamadı.</p>}
      {sonuc?.durum === 'okundu' && (sonuc.eslemeler.length === 0
        ? <p className="ipucu">Yayınlanan port yok.</p>
        : <table aria-label="Compose port eşlemesi">
            <thead><tr><th>Servis</th><th>Yayın portu</th><th>Hedef port</th><th>Dosya</th></tr></thead>
            <tbody>{sonuc.eslemeler.map((e, i) => (
              <tr key={`${e.servis}:${e.hedefPort}:${e.protokol}:${i}`}>
                <td>{e.servis}</td>
                <td>{e.yayinPort === null ? 'Yayınlanmıyor' : `${e.yayinPort}/${e.protokol}`}</td>
                <td>{e.hedefPort}/{e.protokol}</td>
                <td>{e.dosyaylaAyni === null ? 'Dosyada yok' : e.dosyaylaAyni ? 'Dosyayla aynı' : 'Dosyadan farklı'}</td>
              </tr>
            ))}</tbody>
          </table>)}
    </div>
  );
}
