// Bellek kritikken yeni terminal/kabuk/iş açılışı için satır içi onay. Renderer kademeyi biliyorsa çağrıdan önce,
// host `bellek_kritik` dönerse sonra sorulur; evet ⇒ aynı çağrı `kaynakOnayi: true` ile. Disk dolu onayla aşılmaz.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { KAYNAK_HATA_KODLARI } from '@ofis/contracts';
import type { Sonuc } from '../../durum/istemci.js';
import { useBellekKademesi } from '../../durum/kaynakDurumu.js';

export const BELLEK_ONAY_METNI = 'Bellek kritik. Yine de açılsın mı?';

/** `kaynakOnayi` parametresi: yalnız onaylanınca eklenir (sözleşmede `z.literal(true).optional()`). */
export function kaynakOnayiParam(onay: boolean): { kaynakOnayi?: true } {
  return onay ? { kaynakOnayi: true } : {};
}

/** Açılış çağrısını bellek kapısından geçirir; vazgeçilirse null (çağıran yok sayar). */
export type KaynakKapisi = <T>(cagri: (kaynakOnayi: boolean) => Promise<Sonuc<T> | null>) => Promise<Sonuc<T> | null>;

/** Kapısız çağrı (onay sorulamayan yerler, ör. kendiliğinden açılan kabuk). */
export const kapisiz: KaynakKapisi = (cagri) => cagri(false);

export interface BellekOnayi {
  kapili: KaynakKapisi;
  /** Doğrudan sorar (ör. yeni proje onaylandı ama terminal `bellek_kritik` ile açılmadı). */
  sor(): Promise<boolean>;
  /** Renderer'ın bildiği son bellek kademesi kritik mi. */
  kritikMi(): boolean;
  /** Bekleyen soru yokken null. */
  readonly kutu: ReactNode;
}

export function useBellekOnayi(): BellekOnayi {
  const kritik = useBellekKademesi() === 'kritik';
  const kritikRef = useRef(kritik);
  kritikRef.current = kritik;
  const [soruyor, setSoruyor] = useState(false);
  const cozucu = useRef<((evet: boolean) => void) | null>(null);

  const sor = useCallback(() => new Promise<boolean>((coz) => {
    cozucu.current?.(false);
    cozucu.current = coz;
    setSoruyor(true);
  }), []);
  const yanitla = useCallback((evet: boolean) => {
    const c = cozucu.current;
    cozucu.current = null;
    setSoruyor(false);
    c?.(evet);
  }, []);
  // Bileşen sökülürse bekleyen soru "hayır" sayılır.
  useEffect(() => () => {
    const c = cozucu.current;
    cozucu.current = null;
    c?.(false);
  }, []);

  const kapili = useCallback(async function kapili<T>(cagri: (kaynakOnayi: boolean) => Promise<Sonuc<T> | null>) {
    if (kritikRef.current) return (await sor()) ? cagri(true) : null;
    const s = await cagri(false);
    if (s === null || s.ok || s.kod !== KAYNAK_HATA_KODLARI.bellekKritik) return s;
    return (await sor()) ? cagri(true) : null;
  }, [sor]);
  const kritikMi = useCallback(() => kritikRef.current, []);

  const kutu = soruyor ? (
    <div className="uyari-kutusu" role="alert">
      <strong>{BELLEK_ONAY_METNI}</strong> Mac'in belleği baskı altında; yeni terminal uygulamayı yavaşlatabilir.
      <div className="satir-dugmeler">
        <button type="button" onClick={() => yanitla(true)}>Evet, aç</button>
        <button type="button" className="ikincil" onClick={() => yanitla(false)}>Vazgeç</button>
      </div>
    </div>
  ) : null;
  return { kapili, sor, kritikMi, kutu };
}
