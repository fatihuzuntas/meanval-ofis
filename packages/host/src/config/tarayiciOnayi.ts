// Tarayıcı kontrolü yetki genişletmesidir: Chrome cihazı bağlama ve kip gevşetme dış düzenlemede onaylıdır.
import type { FarkYolu } from './etkinDeger.js';

const TARAYICI_DERECESI: Readonly<Record<string, number>> = {
  kapali: 0,
  onayli: 1,
  serbest: 2,
};

function derece(deger: unknown): number {
  return typeof deger === 'string' ? (TARAYICI_DERECESI[deger] ?? 0) : 0;
}

/** Onay gerekiyorsa açıklama döner: kip gevşer ya da hesaba Chrome cihazı bağlanırsa. Sıkılaştırma ve kaldırma serbesttir. */
export function tarayiciOnayi(yol: FarkYolu, onceki: unknown, sonraki: unknown): string | undefined {
  const kipYolu =
    (yol.length === 3 && yol[0] === 'calisanlar' && yol[2] === 'tarayici') ||
    (yol.length === 4 && yol[0] === 'projeler' && yol[2] === 'sorumlu' && yol[3] === 'tarayici');
  if (kipYolu && derece(sonraki) > derece(onceki)) {
    return `Tarayıcı kontrolü genişletildi: ${String(onceki ?? 'yok')} → ${String(sonraki)}`;
  }
  if (yol.length === 3 && yol[0] === 'hesaplar' && yol[2] === 'chromeCihazi' && sonraki !== undefined && sonraki !== onceki) {
    const kisa = String(sonraki).slice(0, 8);
    return `Hesaba Chrome tarayıcısı bağlandı ya da değişti (${kisa}…; bu hesabın Claude çalışanlarında tarayıcı kontrolü açılır)`;
  }
  return undefined;
}
