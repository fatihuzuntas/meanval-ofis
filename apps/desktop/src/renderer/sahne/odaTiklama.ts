// Sahnede odaya tıklama (öneri 7): planlama odasına tıklanınca panel Kişisel → Bugün'e geçer.
// Dinleyiciler kabarcık evresinde: sürükle-bırak karakteri yakalama evresinde tutunca (stopImmediatePropagation)
// buraya ulaşmaz. Kamera sürüklemesi kayma eşiğiyle elenir. Yalnız hedef kimliği bildirilir.
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { RefObject } from 'react';
import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import type { Yerlesim } from '@ofis/yerlesim';
import type { SahneDenetcisi } from './denetci.js';
import { useSahneDeposu } from './depo.js';
import { odaHedefi, tiklamaMi, zemindekiOda, type OdaHedefi } from './mantik/odaSecimi.js';

export interface OdaTiklamaKaynagi {
  /** İmlecin zemin noktası (x, z); kesişme yoksa null. */
  zemin(e: PointerEvent): { x: number; z: number } | null;
  /** Çizilen yerleşim; sahne kurulmadıysa null. */
  yerlesim(): Yerlesim | null;
  kayitModu(): boolean;
  /** Sinema kipi gibi tıklamanın panel açmaması gereken anlar. */
  etkin(): boolean;
  secildi(h: OdaHedefi): void;
}

/** Tuval öğesine tıklama ve imleç dinleyicilerini bağlar; söküm işlevi döner. */
export function odaTiklamaBagla(el: HTMLElement, k: OdaTiklamaKaynagi): () => void {
  let basis: { id: number; x: number; y: number } | null = null;
  let imlecBizde = false;

  const hedef = (e: PointerEvent): OdaHedefi | null => {
    const y = k.yerlesim();
    if (!y || !k.etkin()) return null;
    const n = k.zemin(e);
    const oda = n ? zemindekiOda(y, n.x, n.z) : null;
    return oda ? odaHedefi(oda, k.kayitModu()) : null;
  };
  const bas = (e: PointerEvent): void => {
    basis = e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  };
  const birak = (e: PointerEvent): void => {
    const b = basis;
    basis = null;
    if (!b || b.id !== e.pointerId || !tiklamaMi(b, { x: e.clientX, y: e.clientY })) return;
    const h = hedef(e);
    if (h !== null) k.secildi(h);
  };
  const iptal = (): void => {
    basis = null;
  };
  // Tıklanabilir oda üstünde el imleci; sürükleme imlecine (grabbing) dokunulmaz.
  const hareket = (e: PointerEvent): void => {
    if (e.buttons !== 0) return;
    const ustunde = hedef(e) !== null;
    if (ustunde && el.style.cursor === '') {
      el.style.cursor = 'pointer';
      imlecBizde = true;
    } else if (!ustunde && imlecBizde) {
      if (el.style.cursor === 'pointer') el.style.cursor = '';
      imlecBizde = false;
    }
  };

  el.addEventListener('pointerdown', bas);
  el.addEventListener('pointerup', birak);
  el.addEventListener('pointercancel', iptal);
  el.addEventListener('pointermove', hareket);
  return () => {
    el.removeEventListener('pointerdown', bas);
    el.removeEventListener('pointerup', birak);
    el.removeEventListener('pointercancel', iptal);
    el.removeEventListener('pointermove', hareket);
    if (imlecBizde && el.style.cursor === 'pointer') el.style.cursor = '';
  };
}

const zeminDuzlemi = new Plane(new Vector3(0, 1, 0), 0);
const isin = new Raycaster();
const ndc = new Vector2();
const v = new Vector3();

export interface OdaTiklamaBaglami {
  readonly denetci: RefObject<SahneDenetcisi | null>;
  readonly kayitModu: boolean;
  /** Verilmezse dinleyici bağlanmaz (panelsiz tuval). */
  readonly secildi: RefObject<((h: OdaHedefi) => void) | undefined>;
}

export function useOdaTiklama(b: OdaTiklamaBaglami): void {
  const { gl, camera } = useThree();
  const kayitModu = b.kayitModu;
  useEffect(() => {
    const el = gl.domElement;
    return odaTiklamaBagla(el, {
      zemin: (e) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return null;
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        isin.setFromCamera(ndc, camera);
        const n = isin.ray.intersectPlane(zeminDuzlemi, v);
        return n ? { x: n.x, z: n.z } : null;
      },
      yerlesim: () => b.denetci.current?.cizimYerlesimi ?? null,
      // Denetçinin modu ve prop birlikte: biri kayıt modundaysa hedef yok.
      kayitModu: () => kayitModu || b.denetci.current?.kayitModu !== false,
      etkin: () => b.secildi.current !== undefined && !useSahneDeposu.getState().sinema,
      secildi: (h) => b.secildi.current?.(h),
    });
  }, [gl, camera, kayitModu, b.denetci, b.secildi]);
}
