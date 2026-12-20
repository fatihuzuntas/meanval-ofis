import type { FaturaKesimVerisi, FaturaTaslagiVerisi, FaturaTopluMuafVerisi } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { paraToplamiParcalari } from '../musteriler/musteriGosterim.js';

/** Toplu kart: adet, para birimi toplamları, ödeme tarihi aralığı ve sonraki karta kalan. */
function topluSatirlari(v: FaturaTopluMuafVerisi): string[] {
  const aralik = v.ilkOdemeTarihi === null || v.sonOdemeTarihi === null ? null : `Ödeme tarihleri: ${tarihMetni(v.ilkOdemeTarihi)} – ${tarihMetni(v.sonOdemeTarihi)}`;
  return [`Geçmiş ${v.adet} ödemeyi "fatura gerekmez" işaretle`, ...paraToplamiParcalari(v.toplam).map((p) => `Toplam: ${p.metin}`),
    ...(aralik === null ? [] : [aralik]), ...(v.kalanAdet > 0 ? [`Sonraki karta kalan: ${v.kalanAdet}`] : [])];
}

export function FaturaTaslakMetni({ veri }: { veri: FaturaTaslagiVerisi | FaturaKesimVerisi | FaturaTopluMuafVerisi }) {
  if (veri.tur === 'fatura_toplu_muaf') return <ul>{topluSatirlari(veri).map((s, i) => <li key={i}>{s}</li>)}</ul>;
  const satirlar = veri.tur === 'fatura_taslagi'
    ? [veri.aciklama, `Tutar: ${paraMetni(veri.tutarKurus, veri.paraBirimi)}`, `Vade: ${tarihMetni(veri.vade)}`]
    : [`Tutar: ${paraMetni(veri.tutarKurus, veri.paraBirimi)}`, `Alacak sayısı: ${veri.odemeIdleri.length}`, ...(veri.not ? [veri.not] : [])];
  const pano = typeof navigator === 'undefined' ? undefined : navigator.clipboard as Clipboard | undefined;
  return <div><ul>{satirlar.map((s, i) => <li key={i}>{s}</li>)}</ul>{pano !== undefined && <button type="button" className="ikincil kucuk" onClick={() => void pano.writeText(satirlar.join('\n')).catch(() => undefined)}>Taslak metnini kopyala</button>}</div>;
}
