// Yeni proje onay akışının ortak yardımcıları (SecimCipi ve GmPlanKarti): bekleyen onayı bırakma ve karar sonucu çözümü.
import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import {
  KAYNAK_HATA_KODLARI, ProjeYeniKararSonucuSemasi, TerminalIsVerSonucuSemasi, type ProjeYeniKararSonucu, type TerminalIsVerSonucu,
} from '@ofis/contracts';
import { hataMetni, type RpcIstemcisi, type Sonuc } from '../../durum/istemci.js';
import { kaynakOnayiParam, type BellekOnayi } from './bellekOnayi.js';

/** Açık onay kartı bırakılınca host'taki `bekliyor` onayı kapatır; ateşle-unut (kapalı onay `onay_kapali` hatası yoksayılır). */
export function bekleyenOnayiBirak(istemci: RpcIstemcisi, onayId: string): void {
  void istemci.cagir('proje.yeniKarar', { onayId, karar: 'reddet' as const }, ProjeYeniKararSonucuSemasi).catch(() => undefined);
}

/** Bekleyen onay kimliğini tutar; `birak` bir kez reddeder, söküm de bırakır. Karar verilince `ref.current = null` yapılır. */
export function useOnayBirakici(istemci: RpcIstemcisi): { ref: MutableRefObject<string | null>; birak: () => void } {
  const ref = useRef<string | null>(null);
  const birak = useCallback(() => {
    const id = ref.current;
    ref.current = null;
    if (id !== null) bekleyenOnayiBirak(istemci, id);
  }, [istemci]);
  useEffect(() => () => birak(), [birak]);
  return { ref, birak };
}

export type KararCozumu =
  | { tur: 'terminal'; terminal: TerminalIsVerSonucu }
  | { tur: 'terminalsiz'; projeId: string; ad: string; uyari: string }
  | { tur: 'kapandi'; uyari?: string };

/**
 * `onaylandi` ama terminal yoksa proje kayıtlıdır: kullanıcı uyarılır, hedef kayıtlı projeye çevrilir. Kişisel konu
 * açılışı başarısız ret ise kart kapanır, neden uyarı olarak döner.
 */
export function kararCoz(veri: ProjeYeniKararSonucu, ad: string): KararCozumu {
  if (veri.terminal !== undefined) return { tur: 'terminal', terminal: veri.terminal };
  const neden = veri.terminalHatasi === undefined || veri.terminalHatasi === '' ? '' : `: ${veri.terminalHatasi}`;
  if (veri.durum !== 'onaylandi') {
    return veri.terminalHatasi === undefined ? { tur: 'kapandi' } : { tur: 'kapandi', uyari: `Kişisel konu terminali açılamadı${neden}` };
  }
  return { tur: 'terminalsiz', projeId: veri.projeId, ad, uyari: `Proje oluşturuldu, terminal açılamadı${neden}` };
}

export type KararParams =
  | { onayId: string; karar: 'onayla'; hash: string }
  | { onayId: string; karar: 'reddet'; kisiselKonuAc?: true };

/** Onaydan açılan terminalin yedek girdisi (karar sonrası `terminal.isVer` + `kaynakOnayi` ile yeniden açmak için). */
export interface KararIsGirdisi {
  soru: string;
  hesapId: string;
  kisiselKonu: string;
  ekler?: readonly string[] | undefined;
}

/**
 * `proje.yeniKarar` bellek kapısıyla. Terminal açan karar (onay ya da kişisel konu) bellek kritik biliniyorsa önce sorulur
 * (vazgeç ⇒ null, kart açık kalır). Karar kaydedildi ama terminal `bellek_kritik` ile açılmadıysa (host sonucu
 * `terminalHataKodu` taşır; onayda kayıtlı proje, retde kişisel konu) sorulur; evet ⇒ aynı hedefte `terminal.isVer`
 * + `kaynakOnayi` (ekler reddedilen açılışta tüketilmez, yeniden gönderilir).
 */
export async function bellekKapiliKarar(
  istemci: RpcIstemcisi, onay: Pick<BellekOnayi, 'sor' | 'kritikMi'>, params: KararParams, girdi: KararIsGirdisi,
): Promise<Sonuc<ProjeYeniKararSonucu> | null> {
  const terminalAcar = params.karar === 'onayla' || params.kisiselKonuAc === true;
  let onaylandi = false;
  if (terminalAcar && onay.kritikMi()) {
    if (!(await onay.sor())) return null;
    onaylandi = true;
  }
  const s = await istemci.cagir('proje.yeniKarar', { ...params, ...kaynakOnayiParam(onaylandi) }, ProjeYeniKararSonucuSemasi);
  if (s === null || !s.ok || onaylandi || !terminalAcar) return s;
  const v = s.veri;
  if (v.terminal !== undefined || v.terminalHataKodu !== KAYNAK_HATA_KODLARI.bellekKritik || !(await onay.sor())) return s;
  const b = await istemci.cagir('terminal.isVer', {
    soru: girdi.soru, hesapId: girdi.hesapId, kaynakOnayi: true as const,
    ...(v.durum === 'onaylandi' ? { projeId: v.projeId } : { kisiselKonu: girdi.kisiselKonu }),
    ...(girdi.ekler === undefined || girdi.ekler.length === 0 ? {} : { ekler: [...girdi.ekler] }),
  }, TerminalIsVerSonucuSemasi);
  if (b === null) return s;
  const temel = v.durum === 'onaylandi'
    ? { durum: v.durum, onayId: v.onayId, projeId: v.projeId, klasorYolu: v.klasorYolu } : { durum: v.durum, onayId: v.onayId };
  return { ok: true, veri: b.ok ? { ...temel, terminal: b.veri } : { ...temel, terminalHatasi: hataMetni(b) } };
}

const TR: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', Ö: 'o', Ş: 's', Ü: 'u' };

export function kisiselKonuSlug(ham: string): string {
  const slug = ham.replace(/[çğıİöşüÇĞÖŞÜ]/g, (h) => TR[h] ?? '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return slug.length > 0 ? slug : 'genel';
}
