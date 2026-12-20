// Üst bar Claude kota çubuğu. Açılışta yalnız host'un SAKLANAN gözlemi okunur (`simdi.durum`); hiçbir sağlayıcı
// süreci başlamaz (M1b sıfır süreç). Etkin yoklama (`hesap.yokla`) yalnız kullanıcının "Yokla" tıklamasıyla yapılır.
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  HesapDurumOlayiSemasi, HesapYoklaSonucuSemasi, SimdiDurumSonucuSemasi,
  type HesapGorunumu, type SimdiDurumSonucu,
} from '@ofis/contracts';
import { useModRev, useOfis, useOlaySurumu } from '../durum/baglam.js';
import type { Sema } from '../durum/istemci.js';
import { Ikon } from '../tasarim/Ikon.js';
import { zamanMetni } from './bicim.js';
import { alanlar } from './olayAlani.js';
import { claudeKotaOzeti, hesapDurumunuUygula, kotaMetni, saklanmisKotaGorunumu } from './kota.js';

// Kayıt modunda host `deployments` içinde boşluklu takma ad (`"Panel 1"`, `"Kurum A"`) döndürür;
// kota çubuğu yalnız `quotas` dizisini katı sözleşmeyle doğrular (d7 KotaCubugu.tsx:39).
const KotaSimdiSemasi: Sema<{ quotas: SimdiDurumSonucu['quotas'] }> = {
  safeParse(d) {
    if (typeof d !== 'object' || d === null || Array.isArray(d)) return { success: false };
    const q = SimdiDurumSonucuSemasi.shape.quotas.safeParse((d as Record<string, unknown>)['quotas']);
    return q.success ? { success: true, data: { quotas: q.data } } : { success: false };
  },
};

export function KotaCubugu({ bagli }: { bagli: boolean }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  const [hesaplar, setHesaplar] = useState<readonly HesapGorunumu[] | null>(null);
  const [hata, setHata] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const surum = useOlaySurumu(olaylar);
  const [uygulananOlay, setUygulananOlay] = useState(0);
  // Yeni hesap.durum olayları yalnız sağlık/limit alanını yerelde günceller; yeni yoklama TETİKLEMEZ.
  const durumOlaylari = useMemo(
    () => olaylar.olaylar.filter((o) => o.type === 'hesap.durum' && o.id > uygulananOlay),
    [olaylar, surum, uygulananOlay],
  );

  const yokla = useCallback(async () => {
    setMesgul(true);
    const s = await istemci.cagir('hesap.yokla', {}, HesapYoklaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    setHata(!s.ok);
    if (s.ok) setHesaplar(s.veri.hesaplar);
  }, [istemci]);

  useEffect(() => {
    if (!bagli) {
      setHesaplar(null);
      return;
    }
    let iptal = false;
    void istemci.cagir('simdi.durum', {}, kayitModu ? KotaSimdiSemasi : SimdiDurumSonucuSemasi).then((s) => {
      // Saklanan gözlem yoksa ya da okunamıyorsa "Kota bilinmiyor" kalır; yoklama kullanıcıya bırakılır.
      if (!iptal && s !== null && s.ok) setHesaplar(s.veri.quotas.map(saklanmisKotaGorunumu));
    });
    return () => {
      iptal = true;
    };
  }, [bagli, istemci, kayitModu, modRev]);

  useEffect(() => {
    if (durumOlaylari.length === 0) return;
    const son = Math.max(uygulananOlay, ...durumOlaylari.map((o) => o.id));
    setHesaplar((onceki) => {
      let sonuc = onceki;
      for (const o of durumOlaylari) {
        // Kayıtlı olay `id` taşır; sözleşme şeması ise katıdır: yük alanları ayrıştırılır.
        const a = alanlar(o);
        const p = HesapDurumOlayiSemasi.safeParse({
          type: o.type, ts: o.ts, hesapId: a['hesapId'], durum: a['durum'], ...(typeof a['limitBitis'] === 'number' ? { limitBitis: a['limitBitis'] } : {}),
        });
        if (p.success && sonuc !== null) sonuc = hesapDurumunuUygula(sonuc, p.data.hesapId, p.data.durum, p.data.limitBitis ?? null);
      }
      return sonuc;
    });
    setUygulananOlay(son);
  }, [durumOlaylari, uygulananOlay]);

  const ozet = hesaplar === null ? null : claudeKotaOzeti(hesaplar, Date.now());
  return (
    <div className="kota-cubugu" role="group" aria-label="Claude kotası">
      <span
        className={ozet?.eski === true ? 'kota-metin kota-hap eski' : 'kota-metin kota-hap'}
        title={`Claude pencere kullanımı; yüzde yalnız son gözlemden gelir${ozet === null ? '' : ozet.gozlem === null ? ' (gözlem yok)' : ` (gözlem ${zamanMetni(ozet.gozlem)})`}`}
      >{kotaMetni(ozet)}</span>
      {ozet !== null && (
        <span className="ipucu kota-gozlem">
          {ozet.gozlem === null ? 'gözlem yok' : `gözlem ${zamanMetni(ozet.gozlem)}`}
        </span>
      )}
      {ozet?.eski === true && ozet.gozlem !== null && <span className="rozet sari">Eski veri</span>}
      {ozet?.tasarruf === true && !ozet.ofisDur && <span className="rozet sari">Tasarruf modeli</span>}
      {ozet?.ofisDur === true && <span className="rozet kirmizi" role="status" title="Ofis durdu: Claude eşiği aşıldı" aria-label="Ofis durdu: Claude eşiği aşıldı">Ofis durdu</span>}
      {ozet?.saglik === 'limitli' && <span className="rozet kirmizi">Limitli{ozet.limitBitis !== null ? ` · ${zamanMetni(ozet.limitBitis)}` : ''}</span>}
      {hata && <span className="rozet sari">Yoklanamadı</span>}
      <button type="button" className="ikincil kucuk" disabled={!bagli || mesgul} onClick={() => void yokla()} aria-label="Kotayı yokla" title="Kotayı yokla"><Ikon ad="dongu" boyut={14} /></button>
    </div>
  );
}
