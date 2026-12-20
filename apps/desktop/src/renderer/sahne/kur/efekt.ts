// Tek seferlik görsel efektler: uygulama monitörü/LED'i ve devir ışık izi (plan §12.7).
import { Matrix4, Vector3 } from 'three';
import type { MeshBasicMaterial } from 'three';
import type { NoktaEki } from '../mantik/etiket.js';
import type { Nokta3 } from './mobilya.js';
import { ornekRengi } from './kume.js';
import type { OfisNesneleri } from './ofis.js';

const IZ_MS = 3000;
const tmpM = new Matrix4();
const tmpV = new Vector3();

export interface IsikIzi {
  readonly a: string;
  readonly b: string;
  readonly bas: number;
}

/** Çalışan uygulaması olan projenin ikinci monitörü görünür ve yeşil; arşivde kutu LED'i yanar. */
export function uygulamaGorselleri(n: OfisNesneleri, uygulamalar: ReadonlyMap<string, number>): void {
  const m = n.mobilya;
  let monitorVar = false;
  for (const [projeId, i] of m.monitorIndeksi) {
    const acik = uygulamalar.has(projeId);
    monitorVar ||= acik;
    const o = m.monitorOrnekleri[i];
    if (!o) continue;
    const olcek = acik ? 1 : 0;
    for (const mesh of [m.monitor, m.monitorEkran]) {
      tmpM.makeRotationY(o.ry ?? 0).scale(tmpV.set(olcek, olcek, olcek)).setPosition(o.x, o.y, o.z);
      mesh.setMatrixAt(i, tmpM);
      mesh.instanceMatrix.needsUpdate = true;
    }
    ornekRengi(m.monitorEkran, i, acik ? 0x2fd15a : 0x101216);
  }
  m.monitor.visible = monitorVar;
  m.monitorEkran.visible = monitorVar;
  for (const [projeId, i] of m.ledIndeksi) ornekRengi(m.led, i, uygulamalar.has(projeId) ? 0x3ddc84 : 0x2a2d33);
}

/** Devir ışık izi: kaynaktan hedefe uzayan, sönen şerit. Bittiyse null döner. */
export function izGuncelle(n: OfisNesneleri, iz: IsikIzi | null, saat: number, bas: ReadonlyMap<string, Vector3>): IsikIzi | null {
  const mesh = n.iz;
  if (iz === null) {
    mesh.visible = false;
    return null;
  }
  const gecen = saat - iz.bas;
  const a = bas.get(iz.a);
  const b = bas.get(iz.b);
  if (gecen >= IZ_MS || !a || !b) {
    mesh.visible = false;
    return null;
  }
  const uzunluk = Math.hypot(b.x - a.x, b.z - a.z);
  mesh.visible = true;
  mesh.position.set((a.x + b.x) / 2, 2.4, (a.z + b.z) / 2);
  mesh.rotation.set(0, Math.atan2(b.x - a.x, b.z - a.z), 0);
  mesh.scale.set(0.12, 0.05, Math.max(0.1, uzunluk * Math.min(1, gecen / 800)));
  (mesh.material as MeshBasicMaterial).opacity = 0.85 * (1 - gecen / IZ_MS);
  return iz;
}

/** Uygulama portu (monitör/kutu üstünde) ve ipucu (baş üstünde) hapları. */
export function noktaEkleri(
  uygulamalar: ReadonlyMap<string, number>, ipuclari: ReadonlyMap<string, string>,
  uygulamaNoktasi: ReadonlyMap<string, Nokta3>, bas: ReadonlyMap<string, Vector3>,
): NoktaEki[] {
  const sonuc: NoktaEki[] = [];
  for (const [projeId, port] of uygulamalar) {
    const n = uygulamaNoktasi.get(projeId) ?? bas.get(projeId);
    if (n) sonuc.push({ anahtar: `u:${projeId}`, tur: 'uygulama', metin: `:${port}`, x: n.x, y: n.y, z: n.z });
  }
  for (const [projeId, metin] of ipuclari) {
    const n = bas.get(projeId);
    if (n) sonuc.push({ anahtar: `i:${projeId}`, tur: 'ipucu', metin: `? ${metin}`, x: n.x, y: n.y + 0.4, z: n.z });
  }
  return sonuc;
}
