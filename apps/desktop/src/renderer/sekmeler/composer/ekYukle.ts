// Görsel eki: istemci doğrulaması, 512 KiB'lık base64 parçalama ve sıralı `ek.yukle` (host: packages/contracts/src/ek.ts).
import { EK_ADET_SINIRI, EK_DOSYA_BAYT, EK_PARCA_BAYT, EkYukleSonucuSemasi } from '@ofis/contracts';
import type { RpcIstemcisi } from '../../durum/istemci.js';

export const EK_TURLERI = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const EK_KABUL = EK_TURLERI.join(',');

export interface EkKaydi {
  anahtar: string;
  ekId: string;
  ad: string;
  boyut: number;
  onizleme: string | null;
  durum: 'bekliyor' | 'yukleniyor' | 'tamam' | 'hata';
  /** 0..1 */
  ilerleme: number;
  hata: string | null;
}

export function boyutMetni(bayt: number): string {
  if (bayt >= 1024 * 1024) return `${(bayt / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bayt / 1024))} KB`;
}

/** Eklenemezse Türkçe neden, uygunsa null. `mevcut` = zaten listede olan ek sayısı. */
export function ekDogrula(dosya: { name: string; type: string; size: number }, mevcut: number): string | null {
  if (mevcut >= EK_ADET_SINIRI) return `En fazla ${EK_ADET_SINIRI} görsel eklenebilir.`;
  if (!(EK_TURLERI as readonly string[]).includes(dosya.type)) return `${dosya.name}: yalnız PNG, JPEG, WebP veya GIF eklenebilir.`;
  if (dosya.size === 0) return `${dosya.name}: dosya boş.`;
  if (dosya.size > EK_DOSYA_BAYT) return `${dosya.name}: ${boyutMetni(dosya.size)}; en fazla ${boyutMetni(EK_DOSYA_BAYT)} olabilir.`;
  return null;
}

function b64(bayt: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bayt.length; i += 0x8000) s += String.fromCharCode(...bayt.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Bayt dizisini en çok 512 KiB'lık parçalara bölüp her birini ayrı base64 yapar. */
export function parcala(bayt: Uint8Array): string[] {
  const parcalar: string[] = [];
  for (let i = 0; i < bayt.length; i += EK_PARCA_BAYT) parcalar.push(b64(bayt.subarray(i, i + EK_PARCA_BAYT)));
  return parcalar;
}

function okuBayt(dosya: Blob): Promise<Uint8Array> {
  if (typeof dosya.arrayBuffer === 'function') return dosya.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((coz, red) => {
    const o = new FileReader();
    o.onload = () => coz(new Uint8Array(o.result as ArrayBuffer));
    o.onerror = () => red(new Error('Dosya okunamadı.'));
    o.readAsArrayBuffer(dosya);
  });
}

export interface YuklemeSecenegi {
  ilerle: (oran: number) => void;
  iptalMi: () => boolean;
}

/** Parçaları sırayla yükler; hata metni (başarıda null) döner. */
export async function ekYukle(istemci: RpcIstemcisi, ekId: string, dosya: Blob, sec: YuklemeSecenegi): Promise<string | null> {
  let parcalar: string[];
  try {
    parcalar = parcala(await okuBayt(dosya));
  } catch {
    return 'Dosya okunamadı.';
  }
  for (let sira = 0; sira < parcalar.length; sira++) {
    if (sec.iptalMi()) return null;
    const s = await istemci.cagir('ek.yukle', { ekId, sira, toplam: parcalar.length, b64: parcalar[sira] }, EkYukleSonucuSemasi);
    if (s === null) return 'Yükleme yanıtı eski oturumdan geldi; yeniden dene.';
    if (!s.ok) return s.kod === 'kayit_modu' ? 'Kayıt modunda görsel yüklenemez.' : s.mesaj;
    sec.ilerle((sira + 1) / parcalar.length);
  }
  return null;
}
