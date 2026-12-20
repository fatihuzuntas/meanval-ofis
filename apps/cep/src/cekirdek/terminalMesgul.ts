// Terminal satırının "meşgul" gösterimi: saf kurallar (React'siz). Alanlar host bayrağı açıkken gelir.
import type { IsDurdurYuku, TerminalIsi } from '@ofis/mobil-protokol';
import type { Ton } from '../bilesenler/Rozet.js';

export const KES_ARAC_ESIK_MS = 5 * 60_000;
export const SON_OLAY_GOSTER_MS = 3 * 60_000;
export const KES_ONAY_MS = 4000;

/** < 60 dk: `N dk` (en az 1); üstü `S sa D dk`. */
export function sureMetni(ms: number): string {
  const dk = Math.max(1, Math.floor(ms / 60_000));
  return dk < 60 ? `${dk} dk` : `${Math.floor(dk / 60)} sa ${dk % 60} dk`;
}

export function terminalCanli(t: TerminalIsi): boolean {
  return t.durum === 'calisiyor' || t.durum === 'onayBekliyor' || t.durum === 'yanitBekliyor';
}

export function mesgulRozeti(t: TerminalIsi): { etiket: string; ton: Ton } | null {
  return t.dongu === true && t.durum === 'calisiyor' ? { etiket: 'Döngüde', ton: 'uyari' } : null;
}

export function mesgulSatirlari(t: TerminalIsi, simdi: number): string[] {
  if (t.gizli || !terminalCanli(t)) return [];
  const calisiyor = t.durum === 'calisiyor';
  const s: string[] = [];
  if (calisiyor && t.dongu === true) s.push("Döngüde: bir Stop kancası Claude'u yeniden başlatıyor");
  if (calisiyor && t.acikArac !== undefined) s.push(`${t.acikArac.ad} ${sureMetni(simdi - t.acikArac.baslangic)}'dır sürüyor`);
  if (t.sirada !== undefined && t.sirada > 0) {
    s.push(t.durum === 'yanitBekliyor' ? `Mesajın sırada (${t.sirada})` : `Claude meşgul · mesajın sırada (${t.sirada})`);
  }
  if (calisiyor && t.acikArac === undefined && t.dongu !== true && t.sonOlay !== undefined && simdi - t.sonOlay >= SON_OLAY_GOSTER_MS) {
    s.push(`Son hareket ${sureMetni(simdi - t.sonOlay)} önce`);
  }
  return s;
}

export function kesOnerilir(t: TerminalIsi, simdi: number): boolean {
  return !t.gizli && t.durum === 'calisiyor' && (t.sirada ?? 0) > 0
    && (t.dongu === true || (t.acikArac !== undefined && simdi - t.acikArac.baslangic >= KES_ARAC_ESIK_MS));
}

export function dikkatIster(t: TerminalIsi, simdi: number): boolean {
  return t.dongu === true || t.teslimSorunu === true || kesOnerilir(t, simdi);
}

/** "Kes ve işlet" koşulu: Mac yalnız bu tur (aynı açık araç, döngü) sürüyorsa keser; bayat dokunuş başka turu kesmez. */
export function kesKosulu(t: TerminalIsi): NonNullable<IsDurdurYuku['kosul']> {
  return { ...(t.acikArac === undefined ? {} : { acikArac: t.acikArac.baslangic }), ...(t.dongu === true ? { dongu: true as const } : {}) };
}
