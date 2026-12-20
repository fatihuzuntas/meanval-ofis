// Bekleyen telefondan çalıştırma istekleri: kaynak host'un `calistir.uzaktanListe` listesi (bellek içi, süreli).
// `telegram.komut` olayında ve istek varken 30 sn'de bir yeniden çekilir; kayıt modu revizyonunda sonuçlar atılır.
import { useEffect, useState } from 'react';
import {
  UzaktanIstekKararSonucuSemasi, UzaktanIstekListeSonucuSemasi, type UzaktanIstek,
} from '@ofis/contracts';
import { useModRev, useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { useUzaktanIstekSayisiBildir } from './rozetSayaci.js';
import { UZAKTAN_SONUC_METINLERI, UzaktanIstekKarti, type UzaktanKararDurumu } from './UzaktanIstekKarti.js';

const KAPANAN_SONUCLAR: ReadonlySet<string> = new Set(['baslatildi', 'reddedildi', 'zaten_calisiyor']);

/** Host'ta isteği kapatan hata kodları (plan değişti, süre doldu, yetki kalktı, başlatma hatası). */
function kapatanHata(kod: string): boolean {
  return kod.startsWith('calistir_') || kod === 'uzaktan_istek_yok' || kod === 'uzaktan_kapali';
}

interface Kayit { istek: UzaktanIstek; durum: UzaktanKararDurumu }

export function UzaktanIstekler() {
  const { istemci, olaylar } = useOfis();
  const modRev = useModRev(istemci);
  const [tur, setTur] = useState(0);
  const [kayitlar, setKayitlar] = useState<{ rev: number; harita: ReadonlyMap<string, Kayit> }>({ rev: modRev, harita: new Map() });
  const yenile = (): void => setTur((n) => n + 1);

  useEffect(() => olaylar.dinle((o) => { if (o.type === 'telegram.komut') yenile(); }), [olaylar]);
  const liste = useVeri(() => istemci.cagir('calistir.uzaktanListe', {}, UzaktanIstekListeSonucuSemasi), `uzaktan:${tur}`);
  const simdi = Date.now();
  const acik = (liste.veri?.istekler ?? []).filter((i) => i.sonGecerlilik > simdi);
  // Sekme rozeti (bulgu P2-11): yalnız sayı; panel gizliyken de kurulu olduğundan başka sekmede de güncel.
  useUzaktanIstekSayisiBildir(acik.length);

  useEffect(() => {
    if (acik.length === 0) return;
    const zaman = window.setInterval(yenile, 30_000);
    return () => window.clearInterval(zaman);
  }, [acik.length]);

  // Kayıt modu değişince eski revizyonun (gerçek adlı) sonuç kartları ekranda kalmaz.
  const harita = kayitlar.rev === modRev ? kayitlar.harita : new Map<string, Kayit>();

  async function karar(istek: UzaktanIstek, k: 'onayla' | 'reddet'): Promise<void> {
    const s = await istemci.cagir('calistir.uzaktanKarar', { istekId: istek.istekId, karar: k }, UzaktanIstekKararSonucuSemasi);
    if (s === null) return;
    const durum: UzaktanKararDurumu = s.ok
      ? { metin: UZAKTAN_SONUC_METINLERI[s.veri.durum], hata: false, kapali: KAPANAN_SONUCLAR.has(s.veri.durum) }
      : { metin: hataMetni(s), hata: true, kapali: kapatanHata(s.kod) };
    setKayitlar((o) => ({ rev: modRev, harita: new Map(o.rev === modRev ? o.harita : []).set(istek.istekId, { istek, durum }) }));
    yenile();
  }

  const acikIdler = new Set(acik.map((i) => i.istekId));
  // Kapanan isteğin sonucu (ör. Başlatıldı) liste yenilense de bu oturumda kartta kalır.
  const gorunen = [...acik, ...[...harita.values()].filter((k) => k.durum.kapali && !acikIdler.has(k.istek.istekId)).map((k) => k.istek)];
  if (gorunen.length === 0) return null;
  return (
    <ul className="kart-listesi bekleyen-kartlar" aria-label="Telefondan çalıştırma istekleri">
      {gorunen.map((i) => <UzaktanIstekKarti key={i.istekId} istek={i} durum={harita.get(i.istekId)?.durum ?? null} onKarar={karar} />)}
    </ul>
  );
}
