// Teslim paneli: outbox olaylarından hazırlandı / gönderildi / teslim belirsiz / başarısız.
// Gönderildi, alıcının gördüğü anlamına gelmez; exactly-once iddiası yoktur (plan §21.3).
import { useMemo, useState } from 'react';
import { useOfis, useOlaySurumu } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { zamanMetni } from '../ortak/bicim.js';
import { BosDurum } from '../tasarim/Durum.js';
import { DurumRozeti, SayacSeridi } from '../tasarim/Rozet.js';
import type { Ton } from '../tasarim/ton.js';
import { telegramAcik } from '../ozellikler.js';
import { PolitikaKabulu } from './PolitikaKarti.js';
import { teslimKayitlari, teslimOzeti, TESLIM_ETIKETLERI, type TeslimDurumu } from './teslimDurumu.js';

const TONLAR: Readonly<Record<TeslimDurumu, Ton>> = { hazirlandi: 'durgun', gonderildi: 'iyi', belirsiz: 'uyari', basarisiz: 'hata' };

export function Teslim() {
  const { istemci, olaylar } = useOfis();
  const surum = useOlaySurumu(olaylar);
  const kayitlar = useMemo(() => teslimKayitlari(olaylar.olaylar), [olaylar, surum]);
  const ozet = teslimOzeti(kayitlar);
  const [mesgul, setMesgul] = useState<string | null>(null);
  const [hata, setHata] = useState<string | null>(null);

  async function yenidenDene(outboxId: string) {
    if (mesgul !== null) return;
    setMesgul(outboxId);
    setHata(null);
    const s = await istemci.cagirDaralt('bildirim.yenidenDene', { outboxId });
    setMesgul(null);
    if (s !== null && !s.ok) setHata(hataMetni(s));
  }

  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi"><h2>Teslim</h2></div>
      {telegramAcik() && <PolitikaKabulu kanal="telegram" />}
      <PolitikaKabulu kanal="mac" />
      <SayacSeridi etiket="Teslim özeti" kalemler={(Object.keys(TESLIM_ETIKETLERI) as TeslimDurumu[]).map((d) => (
        { ton: TONLAR[d], sayi: ozet[d], etiket: TESLIM_ETIKETLERI[d], ...(d === 'hazirlandi' ? { ikon: 'saat' as const } : {}) }
      ))} />
      <p className="ipucu">Gönderildi, mesajın okunduğu anlamına gelmez; "teslim belirsiz" kayıtlar yeniden denenir ve aynı mesaj iki kez gelebilir.</p>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {kayitlar.length === 0 ? <BosDurum ikon="mesaj" metin="Henüz bildirim yok." /> : (
        <table aria-label="Bildirimler">
          <thead><tr><th>Bildirim</th><th>Durum</th><th>Zaman</th><th /></tr></thead>
          <tbody>
            {kayitlar.map((k) => (
              <tr key={k.outboxId}>
                <td><code>{k.outboxId.slice(0, 8)}</code></td>
                <td>
                  <DurumRozeti ton={TONLAR[k.durum]} etiket={TESLIM_ETIKETLERI[k.durum]} {...(k.durum === 'hazirlandi' ? { ikon: 'saat' as const } : {})} />
                  {k.sayi !== undefined && <span className="ipucu"> deneme {k.sayi}</span>}
                  {k.tur !== undefined && <span className="ipucu"> · {k.tur}</span>}
                </td>
                <td>{zamanMetni(k.ts)}</td>
                <td>
                  {k.durum === 'basarisiz' && (
                    <button type="button" className="ikincil" disabled={mesgul !== null} onClick={() => void yenidenDene(k.outboxId)}>Yeniden dene</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
