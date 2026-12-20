// GM plan kartı (plan adımları, onayla/reddet) ve plan olayı çözümü. "Görev ver" formu `GorevKime.tsx`'te.
import { useId, useState } from 'react';
import { GmSonucuSemasi, PlanHazirOlayiSemasi, type GmSonucu, type KayitliOlay } from '@ofis/contracts';
import { useOfis } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { alanlar } from '../ortak/olayAlani.js';

export { GorevKime } from './GorevKime.js';

export type GmGorevi = Extract<GmSonucu, { tur: 'gorev' }>;

const ADIM = {
  bekliyor: 'Bekliyor', kuyrukta: 'Kuyrukta', basliyor: 'Başlıyor', calisiyor: 'Çalışıyor',
  onay_bekliyor: 'Onay bekliyor', limit_bekliyor: 'Limit bekliyor', bitti: 'Bitti', hata: 'Hata',
  interrupted: 'Kesildi', iptal: 'İptal edildi', external: 'Dışarıda sürdürülecek',
};

export interface PlanAdayi {
  calisanId: string;
  projeId?: string | null;
  saglayici?: string | null;
  yetenek?: string | null;
  ozet?: string | null;
}

function metinSec(d: unknown): string | null {
  return typeof d === 'string' && d.trim().length > 0 ? d.trim() : null;
}

export function planAdimlari(olaylar: readonly KayitliOlay[], gorevId: string): readonly PlanAdayi[] {
  const olay = olaylar.findLast((o) => o.type === 'plan.hazir' && alanlar(o)['gorevId'] === gorevId);
  if (olay === undefined) return [];
  const yuk = alanlar(olay);
  const hamAdimlar = Array.isArray(yuk['adimlar']) ? yuk['adimlar'] : null;
  if (hamAdimlar !== null && hamAdimlar.length > 0) {
    const cozulmus: PlanAdayi[] = [];
    for (const kalem of hamAdimlar) {
      if (typeof kalem !== 'object' || kalem === null || Array.isArray(kalem)) continue;
      const a = kalem as Record<string, unknown>;
      const calisanId = metinSec(a['calisanId'] ?? a['birim']);
      if (calisanId === null) continue;
      const projeId = metinSec(a['projeId'] ?? a['proje']);
      const saglayici = metinSec(a['saglayici'] ?? a['profilId']);
      const yetenek = metinSec(a['yetenek']);
      const ozet = metinSec(a['ozet'] ?? a['gorev']);
      cozulmus.push({
        calisanId,
        ...(projeId === null ? {} : { projeId }),
        ...(saglayici === null ? {} : { saglayici }),
        ...(yetenek === null ? {} : { yetenek }),
        ...(ozet === null ? {} : { ozet }),
      });
    }
    if (cozulmus.length > 0) return cozulmus;
  }
  const s = PlanHazirOlayiSemasi.safeParse({
    type: olay.type, ts: olay.ts, gorevId,
    hedefCalisanId: yuk['hedefCalisanId'], adimlar: yuk['adimlar'],
  });
  if (!s.success) return [];
  return s.data.adimlar ?? (s.data.hedefCalisanId === undefined ? [] : [{ calisanId: s.data.hedefCalisanId }]);
}

export function planOlayOzeti(olaylar: readonly KayitliOlay[], gorevId: string): string | null {
  const olay = olaylar.findLast((o) => o.type === 'plan.hazir' && alanlar(o)['gorevId'] === gorevId);
  return olay === undefined ? null : metinSec(alanlar(olay)['ozet']);
}

export function GmPlanKarti({ gorevId, plan, adaylar, ozet }: {
  gorevId: string;
  plan: GmGorevi | undefined;
  adaylar: readonly PlanAdayi[];
  ozet?: string | null;
}) {
  const { istemci, kayitModu } = useOfis();
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [karar, setKarar] = useState<string | null>(null);
  const adimlar = plan?.adimlar;
  const gorunenOzet = plan?.ozet ?? ozet ?? null;
  const baslik = useId();

  async function onayla(onay: boolean) {
    if (mesgul || karar !== null) return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('gm.planOnayla', { gorevId, onay }, GmSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    if (s.veri.tur !== 'gorev' || s.veri.durum === 'plan_bekliyor') return setHata('Plan kararı tamamlanamadı.');
    setKarar(s.veri.durum === 'iptal' ? 'Plan reddedildi.' : 'Plan onaylandı.');
  }

  return <li className="kart gorev-karti" aria-labelledby={baslik}>
    <h3 id={baslik}>Genel müdür planı · {gorevId.slice(0, 8)}</h3>
    {karar === null && <span className="rozet sari">Plan onayı bekliyor</span>}
    {gorunenOzet !== null && !kayitModu && <p>{gorunenOzet}</p>}
    {adimlar !== undefined && adimlar.length > 0 ? <ol>
      {adimlar.map((a) => <li key={a.idx}>
        <strong>{a.calisanId}</strong> · {a.saglayici}{a.projeId !== null && <> · {a.projeId}</>}
        {a.yetenek !== null && <> · {a.yetenek}</>} · {ADIM[a.durum]}
        {a.sira !== null && <> · Kuyruk sırası {a.sira}</>}
      </li>)}
    </ol> : adaylar.length > 0 ? <ol>{adaylar.map((a, i) => <li key={i}>
      {a.calisanId}
      {a.saglayici != null && <> · {a.saglayici}</>}
      {a.projeId != null && !kayitModu && <> · {a.projeId}</>}
      {a.yetenek != null && <> · {a.yetenek}</>}
      {a.ozet != null && !kayitModu && <> — {a.ozet}</>}
    </li>)}</ol>
      : <p className="ipucu">Bu görünümde adım ayrıntısı yok.</p>}
    {karar === null && <div className="satir-dugmeler">
      <button type="button" disabled={mesgul} onClick={() => void onayla(true)}>Planı onayla</button>
      <button type="button" className="ikincil" disabled={mesgul} onClick={() => void onayla(false)}>Planı reddet</button>
    </div>}
    <p role="status" className="basari">{karar}</p>
    {hata !== null && <p role="alert" className="hata">{hata}</p>}
  </li>;
}

