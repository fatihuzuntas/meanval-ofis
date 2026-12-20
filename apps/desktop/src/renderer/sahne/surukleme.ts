// 3B sürükle-bırak (M12 kabul 4): proje sorumlusu tutulup bir bölge zeminine bırakılınca
// `proje.durumDegistir` çağrılır; host'un yazdığı `proje.durum` olayı canlı akıştan gelir ve yürüyüşü oynatır.
// Dinleyiciler tuvale yakalama evresinde bağlanır: karakter tutulunca kamera denetimi o sürükleme boyunca kapanır.
import { useThree } from '@react-three/fiber';
import type { CameraControlsImpl } from '@react-three/drei/core/CameraControls.js';
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import type { ProjeYasami } from '@ofis/sahne-model';
import type { SahneDenetcisi } from './denetci.js';
import { useSahneDeposu } from './depo.js';
import { DURUM_ADI, arsivKutuAdaylari, birakmaDurumu, birakmaIstegi, karakterSec } from './mantik/surukle.js';
import type { DurumIstegi, EkranAdayi } from './mantik/surukle.js';

const zeminDuzlemi = new Plane(new Vector3(0, 1, 0), 0);
const isin = new Raycaster();
const ndc = new Vector2();
const v = new Vector3();

export interface SurukleBaglami {
  readonly denetci: RefObject<SahneDenetcisi | null>;
  readonly kontrol: RefObject<CameraControlsImpl | null>;
  readonly durumDegistir: RefObject<((i: DurumIstegi) => Promise<boolean>) | undefined>;
  /** Kayıt modu değişince süren sürükleme hemen iptal edilir; ipucundaki eski ad kalmaz (bulgu d8). */
  readonly kayitModu: boolean;
}

export function useSurukleBirak(b: SurukleBaglami): void {
  const { gl, camera, invalidate } = useThree();
  const iptal = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = gl.domElement;
    let tutulan: { id: string; pointerId: number; hedef: ProjeYasami | null } | null = null;

    const ekranNoktasi = (e: PointerEvent): { x: number; y: number; w: number; h: number } => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
    };
    const zemin = (e: PointerEvent): Vector3 | null => {
      const p = ekranNoktasi(e);
      ndc.set((p.x / p.w) * 2 - 1, -(p.y / p.h) * 2 + 1);
      isin.setFromCamera(ndc, camera);
      return isin.ray.intersectPlane(zeminDuzlemi, v);
    };

    const bas = (e: PointerEvent): void => {
      const d = b.denetci.current;
      if (e.button !== 0 || !d || d.kip !== 'canli' || b.durumDegistir.current === undefined) return;
      const p = ekranNoktasi(e);
      const adaylar: EkranAdayi[] = [];
      const ekle = (id: string, x: number, y: number, z: number): void => {
        v.set(x, y, z).project(camera);
        if (v.z <= 1) adaylar.push({ id, x: ((v.x + 1) / 2) * p.w, y: ((1 - v.y) / 2) * p.h });
      };
      for (const [id, n] of d.basNoktalari()) if (d.projeDurumu(id) !== undefined) ekle(id, n.x, n.y - 0.55, n.z);
      for (const k of arsivKutuAdaylari(d.cizimYerlesimi, (id) => d.projeDurumu(id))) ekle(k.id, k.x, k.y, k.z);
      const id = karakterSec(adaylar, p.x, p.y);
      if (id === null) return;
      // Kamera sürüklemesi başlamasın: aynı öğedeki diğer dinleyicilere geçmez.
      e.stopImmediatePropagation();
      e.preventDefault();
      tutulan = { id, pointerId: e.pointerId, hedef: null };
      if (b.kontrol.current) b.kontrol.current.enabled = false;
      el.setPointerCapture(e.pointerId);
      el.style.cursor = 'grabbing';
      useSahneDeposu.getState().suruklemeAyarla({ ad: d.adlar.karakter(id), hedef: null, x: e.clientX, y: e.clientY });
    };

    const hareket = (e: PointerEvent): void => {
      const d = b.denetci.current;
      if (!tutulan || !d || e.pointerId !== tutulan.pointerId) return;
      e.stopImmediatePropagation();
      const n = zemin(e);
      const hedef = n ? birakmaDurumu(d.yerlesim, n.x, n.z) : null;
      tutulan.hedef = hedef === d.projeDurumu(tutulan.id) ? null : hedef;
      useSahneDeposu.getState().suruklemeAyarla({
        ad: d.adlar.karakter(tutulan.id), hedef: tutulan.hedef === null ? null : DURUM_ADI[tutulan.hedef], x: e.clientX, y: e.clientY,
      });
    };

    const serbest = (pointerId: number): void => {
      tutulan = null;
      if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
      el.style.cursor = '';
      if (b.kontrol.current) b.kontrol.current.enabled = true;
      useSahneDeposu.getState().suruklemeAyarla(null);
    };
    iptal.current = () => {
      if (tutulan) serbest(tutulan.pointerId);
    };

    const birak = (e: PointerEvent): void => {
      const d = b.denetci.current;
      const t = tutulan;
      if (!t || e.pointerId !== t.pointerId) return;
      e.stopImmediatePropagation();
      serbest(e.pointerId);
      const istek = d && e.type === 'pointerup' ? birakmaIstegi(t.id, d.projeDurumu(t.id), t.hedef) : null;
      if (istek) void b.durumDegistir.current?.(istek).then(() => invalidate());
    };

    el.addEventListener('pointerdown', bas, { capture: true });
    el.addEventListener('pointermove', hareket, { capture: true });
    el.addEventListener('pointerup', birak, { capture: true });
    el.addEventListener('pointercancel', birak, { capture: true });
    return () => {
      iptal.current?.();
      iptal.current = null;
      el.removeEventListener('pointerdown', bas, { capture: true });
      el.removeEventListener('pointermove', hareket, { capture: true });
      el.removeEventListener('pointerup', birak, { capture: true });
      el.removeEventListener('pointercancel', birak, { capture: true });
    };
  }, [gl, camera, invalidate, b.denetci, b.kontrol, b.durumDegistir]);

  // Kayıt modu değişti: sürükleme bırakılmadan iptal (istek gönderilmez), ipucu temizlenir.
  useEffect(() => {
    iptal.current?.();
  }, [b.kayitModu]);
}
