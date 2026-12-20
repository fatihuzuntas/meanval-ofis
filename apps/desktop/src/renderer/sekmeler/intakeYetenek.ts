// Host yeteneği: form finansını sağlayıcıya göndermediğini, sohbet tutarlarını maskelediğini bildirir. Eski host
// (uygulama güncellendi, detached host yeniden başlatılmadı) metodu tanımaz; o zaman serbest metin gönderilmez.
import { useCallback, useEffect, useRef, useState } from 'react';
import { IntakeOnizlemeSemasi, IntakeSorularSonucuSemasi, OfisYetenekleriSemasi, type IntakeOnizleme } from '@ofis/contracts';
import type { RpcIstemcisi, Sonuc } from '../durum/istemci.js';

export interface IntakeYetenegi {
  /** null: henüz bilinmiyor; false: bayrak yok ya da okunamadı. */
  yerel: boolean | null;
  /** Son yoklamanın sonucu; yalnız true serbest metni açar. */
  bekle(): Promise<boolean>;
}

export function useIntakeFinansYerel(istemci: RpcIstemcisi, modRev: number): IntakeYetenegi {
  const [yerel, setYerel] = useState<boolean | null>(null);
  const sozRef = useRef<Promise<boolean>>(Promise.resolve(false));
  useEffect(() => {
    let iptal = false;
    // Hata (eski host: bilinmeyen_metod) ya da okunamayan yanıt: yetenek yok sayılır.
    const soz = istemci.cagir('ofis.yetenekler', {}, OfisYetenekleriSemasi)
      .then((s) => s !== null && s.ok && s.veri.intakeFinansYerel === true, () => false);
    sozRef.current = soz;
    void soz.then((v) => {
      if (!iptal) setYerel(v);
    });
    return () => {
      iptal = true;
    };
  }, [istemci, modRev]);
  const bekle = useCallback(() => sozRef.current, []);
  return { yerel, bekle };
}

/**
 * Yarım taslağa dönüş önizlemesi: sıradaki sorular ayrı `intake.sorular` metodundan eklenir (önizleme eski
 * istemcinin katı şemasına uyar). Metot yoksa (eski host) önizlemenin kendi sorular alanı kullanılır.
 */
export async function onizleSorulariyla(istemci: RpcIstemcisi, oturumId: string): Promise<Sonuc<IntakeOnizleme> | null> {
  const [o, s] = await Promise.all([
    istemci.cagir('intake.onizle', { oturumId }, IntakeOnizlemeSemasi),
    istemci.cagir('intake.sorular', { oturumId }, IntakeSorularSonucuSemasi),
  ]);
  if (o?.ok !== true || s?.ok !== true) return o;
  return { ok: true, veri: { ...o.veri, sorular: s.veri.sorular } };
}
