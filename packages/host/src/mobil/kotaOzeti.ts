// Telefona kota özeti (Faz 5): hesap başına sağlık, limit bitişi ve pencereler. Hesap etiketi ve gerçek hesap kimliği
// gitmez; kimlik sağlayıcı içi opak sıradır (`claude-1`). Değişim süzgeciyle: tikte yalnız değişince, canlıya geçişte zorla.
import type { OfisYaml } from '@ofis/contracts';
import type { KotaOzetYuku, MacYuk } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import { kotalariOku } from '../simdi/depo.js';
import { gorunumSuzgeci } from './anliklar.js';

/**
 * `kota.ozet` gönderilsin mi: eski Cep'in katı şeması türü tanımaz ve zarfı reddeder (kuyruk tıkanır).
 * Cep bu sürümle yayınlanıp telefonda yenilenince true yapılmalı (IS_SORUSU_GONDER ile aynı yöntem).
 */
export const KOTA_GONDER = { acik: true };

const SAGLAYICI = new Set(['claude', 'codex', 'agy']);

export function kotaOzetiUret(db: Db, veri: OfisYaml | null, simdi: number, modRev: number, rev: number): KotaOzetYuku {
  const sira = new Map<string, number>();
  const hesaplar: KotaOzetYuku['hesaplar'] = [];
  for (const k of kotalariOku(db, veri, simdi, null)) {
    if (hesaplar.length >= 20 || !SAGLAYICI.has(k.saglayici)) continue;
    const n = (sira.get(k.saglayici) ?? 0) + 1;
    sira.set(k.saglayici, n);
    hesaplar.push({
      id: `${k.saglayici}-${n}`, saglayici: k.saglayici as KotaOzetYuku['hesaplar'][number]['saglayici'],
      saglik: k.saglik.slice(0, 40), limitBitis: tamSayi(k.limitBitis), bayat: k.stale,
      pencereler: k.pencereler.slice(0, 12).map((p) => ({
        ad: p.ad.slice(0, 64), kullanim: p.kullanim === null ? null : Math.max(0, p.kullanim), sifirlanma: tamSayi(p.sifirlanma),
        ...(p.grup === null || p.grup === undefined ? {} : { grup: p.grup.slice(0, 64) }),
      })),
    });
  }
  return { tur: 'kota.ozet', modRev, rev, guncellendi: Math.max(0, Math.trunc(simdi)), hesaplar };
}

function tamSayi(n: number | null): number | null {
  return n === null ? null : Math.trunc(n);
}

export interface KotaGondericiKurulumu {
  db: Db;
  etkin: () => OfisYaml | null;
  kayitModu: Pick<KayitModu, 'rev'>;
  rev: () => number;
  saat: () => number;
  yuk: (y: MacYuk) => Promise<string | null>;
  cihazId: () => string | null;
  log: (satir: string) => void;
}

/** Bayrak kapalıyken hiçbir şey göndermez. `zorla` değilse yalnız içerik değiştiyse gider. */
export function kotaGondericiKur(k: KotaGondericiKurulumu): (zorla: boolean) => Promise<string | null> {
  const suzgec = gorunumSuzgeci(k.yuk);
  return async (zorla) => {
    if (!KOTA_GONDER.acik) return null;
    const c = k.cihazId();
    if (c === null) return null;
    // Kota okuma hatası boşaltmanın geri kalanını durdurmaz.
    try {
      return await suzgec(kotaOzetiUret(k.db, k.etkin(), k.saat(), k.kayitModu.rev, k.rev()), c, zorla);
    } catch {
      k.log('mobil köprü: kota özeti gönderilemedi');
      return null;
    }
  };
}
