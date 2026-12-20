// M13 Coolify yazma düğmeleri (plan §7.2, §7.5): tıklama POST etmez; host'un onay kartını açar
// (`coolify.yazmaHazirla`). POST'u yalnız kart onaylanınca host yürütür (`coolify.yazmaKarar`).
import { useEffect, useRef, useState } from 'react';
import { CoolifyYazmaKartiSemasi, type CoolifyYazmaFiili, type CoolifyYazmaKarti } from '@ofis/contracts';
import { useOfis } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { DurumRozeti } from '../tasarim/Rozet.js';
import type { Ton } from '../tasarim/ton.js';

const FIIL: Record<CoolifyYazmaFiili, string> = { deploy: 'Deploy', restart: 'Yeniden başlat' };
const DURUM: Record<CoolifyYazmaKarti['durum'], string> = {
  acik: 'Onay bekliyor', yurutuluyor: 'Yürütülüyor', yurutuldu: 'Yürütüldü', reddedildi: 'Reddedildi',
  hata: 'Hata', suresi_doldu: 'Süresi doldu',
};
const TON: Record<CoolifyYazmaKarti['durum'], Ton> = {
  acik: 'uyari', yurutuluyor: 'surec', yurutuldu: 'iyi', reddedildi: 'durgun', suresi_doldu: 'durgun', hata: 'hata',
};

/** `bekliyor`: istek sürerken ya da kart (sonuç dahil) ekrandayken true; üst ekran süzgeçte kartı gizlemesin. */
export function CoolifyYazmaDugmeleri({ panelId, uuid, ad, bekliyor }: { panelId: string; uuid: string; ad: string; bekliyor?: (b: boolean) => void }) {
  const { istemci, kayitModu } = useOfis();
  const [kart, setKart] = useState<CoolifyYazmaKarti | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const kilit = useRef(false);
  // Sonuç (Hata/Yürütüldü/…) da sabit kalır: süzgeç kartı söküp mesajı yutmasın; kullanıcı "Kapat" ile bırakır.
  const sabit = mesgul || kart !== null;
  useEffect(() => { bekliyor?.(sabit); return () => bekliyor?.(false); }, [bekliyor, sabit]);
  if (kayitModu) return null; // kayıt modunda yazma yüzeyi yok

  async function calistir(method: 'coolify.yazmaHazirla' | 'coolify.yazmaKarar', params: unknown) {
    if (kilit.current) return;
    kilit.current = true;
    setMesgul(true);
    setHata(null);
    try {
      const s = await istemci.cagir(method, params, CoolifyYazmaKartiSemasi);
      if (s === null) return;
      if (s.ok) setKart(s.veri);
      else setHata(hataMetni(s));
    } finally {
      kilit.current = false;
      setMesgul(false);
    }
  }

  const acik = kart?.durum === 'acik';
  return (
    <div className="satir-dugmeler">
      {(['deploy', 'restart'] as const).map(fiil => (
        <button key={fiil} type="button" className="ikincil" disabled={mesgul || acik}
          aria-label={`${FIIL[fiil]}: ${ad}`}
          onClick={() => void calistir('coolify.yazmaHazirla', { panelId, uuid, fiil })}>{FIIL[fiil]}</button>
      ))}
      {kart !== null && (
        <span role="status" className="t-meta">
          <DurumRozeti ton={TON[kart.durum]} etiket={`${FIIL[kart.fiil]} · ${DURUM[kart.durum]}`} {...(kart.durum === 'acik' ? { ikon: 'saat' as const } : {})} kucuk />
          {kart.mesaj !== null && ` · ${kart.mesaj}`}
        </span>
      )}
      {kart !== null && kart.durum !== 'acik' && kart.durum !== 'yurutuluyor' && (
        <button type="button" className="kucuk ikincil" aria-label={`Sonucu kapat: ${ad}`} onClick={() => setKart(null)}>Kapat</button>
      )}
      {acik && <>
        <button type="button" disabled={mesgul} aria-label={`Onayla: ${FIIL[kart.fiil]} ${ad}`}
          onClick={() => void calistir('coolify.yazmaKarar', { kartId: kart.kartId, onay: true })}>Onayla</button>
        <button type="button" className="ikincil" disabled={mesgul} aria-label={`Reddet: ${FIIL[kart.fiil]} ${ad}`}
          onClick={() => void calistir('coolify.yazmaKarar', { kartId: kart.kartId, onay: false })}>Reddet</button>
      </>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
    </div>
  );
}
