// Günlük brifing kartı (salt-okunur, yalnız sayı). Hata, eski host, yükleme ve kayıt modunda hiç çizilmez.
// Açılışta ve `now.updated` olayında sorulur (yalnız SQLite sayımı); zamanlayıcı yok. Kurum süzgecini bilmez.
import { useEffect, useEffectEvent } from 'react';
import { BrifingSonucuSemasi, type CoolifyPaneli } from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import './suan.css';

// Şu An'ın simdi.durum yanıtındaki panel gözlemlerinden ortam satırı; ek RPC yok.
// Taze + başarılı panel: incelendi, bayat değil, sorun yok. Yalnız onlardaki sağlıksız uygulamalar sayılır.
export interface OrtamGorunumu { anahtar: string; paneller: readonly CoolifyPaneli[]; hata?: true }

export function ortamOzeti(paneller: readonly CoolifyPaneli[]) {
  const guvenilir = (p: CoolifyPaneli) => p.durum === 'incelendi' && p.observedAt !== null && !p.stale && (p.sorun ?? null) === null;
  const taze = paneller.filter(guvenilir);
  return {
    sagliksiz: taze.flatMap((p) => p.uygulamalar).filter((u) => u.saglik === 'sagliksiz').length,
    dogrulanamayan: paneller.length - taze.length,
    panel: paneller.length,
  };
}

export function GunlukBrifing({ ortam, kapsam, anahtar }: { ortam: OrtamGorunumu | null; kapsam: string; anahtar: string }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const brifing = useVeri(() => istemci.cagir('ozet.brifing', {}, BrifingSonucuSemasi), 'gunluk-brifing', !kayitModu);
  const olaylaYenile = useEffectEvent(() => {
    if (!kayitModu && !brifing.yukleniyor) brifing.yenile();
  });
  useEffect(() => olaylar.dinle((o) => {
    if (o.type === 'now.updated') olaylaYenile();
  }), [olaylar]);
  const v = brifing.veri;
  if (kayitModu || brifing.hata !== null || v === null || v.gizli) return null;
  const b = v.bekleyen;
  const guncel = ortam !== null && ortam.anahtar === anahtar ? ortam : null;
  const o = guncel !== null && guncel.hata !== true ? ortamOzeti(guncel.paneller) : null;
  return (
    <section className="kart ozet-karti" aria-label="Günlük brifing">
      <h3>Dünden beri · tüm kurumlar</h3>
      <dl className="ozet-izgara">
        <div><dt>Görev: </dt><dd><strong>{v.gorevler.biten}</strong> bitti · <strong>{v.gorevler.hata}</strong> hata</dd></div>
        <div><dt>Bekleyen: </dt><dd><strong>{b.onay}</strong> onay · <strong>{b.plan}</strong> plan · <strong>{b.limit}</strong> limit · <strong>{b.telafi}</strong> rutin telafisi · <strong>{b.ipucu}</strong> proje önerisi</dd></div>
        <div>
          <dt>Ortam ({kapsam}): </dt>
          <dd>
            {guncel?.hata === true ? 'okunamadı' : o === null ? 'okunuyor…' : o.panel === 0 ? 'panel yok' : <><strong>{o.sagliksiz}</strong> sağlıksız uygulama</>}
            {o !== null && o.dogrulanamayan > 0 && ` · ${o.dogrulanamayan} panel doğrulanamadı (bayat, erişim sorunu veya okunmamış)`}
          </dd>
        </div>
      </dl>
      {v.kesilenKosu > 0 && <p className="ipucu">{v.kesilenKosu} koşu yarıda kesildi</p>}
    </section>
  );
}
