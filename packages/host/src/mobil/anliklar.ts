// Telefona giden anlık görünümler (mobil-uygulama §5, §12): proje listesi, ortam özeti, kayıt modu.
// Kayıt modunda proje/çalışan/kurum kimlik ve adları takma ada iner (sözlük, yoksa opak `proje-1`);
// gerçek ad hiçbir şifreli yüke de girmez. Gelen opak kimlik yalnız kayıt modu açıkken ters eşlemeyle çözülür
// (kapalıyken gerçek kimlikler takma adlarla aynı biçimde olabilir). Çalıştırma profilleri de opak iner.
import type { OfisYaml } from '@ofis/contracts';
import { kanonik, type MacYuk } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { OpakTur } from '../cikis/opakAd.js';
import type { MobilDepo } from './depo.js';

type ProjeListeYuku = Extract<MacYuk, { tur: 'proje.liste' }>;
type OrtamOzetYuku = Extract<MacYuk, { tur: 'ortam.ozet' }>;
type KayitModuYuku = Extract<MacYuk, { tur: 'kayit.modu' }>;
type SuzulenYuk = ProjeListeYuku | OrtamOzetYuku | Extract<MacYuk, { tur: 'is.liste' | 'kota.ozet' }>;

export type KimlikModu = Pick<KayitModu, 'acik' | 'rev' | 'sozlukDisiAd' | 'opakCoz' | 'takmaAdlar'>;

export const OFIS_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface KimlikCevirici {
  /** Telefona giden kimlik (kayıt modunda opak). */
  sun(tur: OpakTur, id: string): string;
  /** Telefondan gelen kimliğin gerçeği: kayıt modunda ters eşleme, kapalıyken olduğu gibi. */
  coz(tur: OpakTur, gelen: string): string;
  /** Telefona giden ad: kayıt modunda sözlük takma adı ya da opak kimlik. */
  ad(tur: OpakTur, id: string, gercekAd: string): string;
}

export function kimlikCeviriciKur(mod: KimlikModu): KimlikCevirici {
  const sozluk = (): Readonly<Record<string, string>> => {
    try {
      return mod.takmaAdlar();
    } catch {
      return {};
    }
  };
  return {
    sun: (tur, id) => (mod.acik ? mod.sozlukDisiAd(tur, id) : id),
    coz: (tur, gelen) => (mod.acik ? mod.opakCoz(tur, gelen) ?? gelen : gelen),
    ad(tur, id, gercekAd) {
      if (!mod.acik) return gercekAd;
      const s = sozluk();
      const takma = (Object.hasOwn(s, gercekAd) ? s[gercekAd] : undefined) ?? (Object.hasOwn(s, id) ? s[id] : undefined);
      return takma ?? mod.sozlukDisiAd(tur, id);
    },
  };
}

/** Çalıştırma profilinin telefona giden kimliği: kayıt modunda yaml sırasıyla `profil-1`, kapalıyken gerçek. */
export function profilSun(mod: { readonly acik: boolean }, profiller: readonly string[], id: string): string {
  if (!mod.acik) return id;
  const i = profiller.indexOf(id);
  return i < 0 ? 'profil' : `profil-${i + 1}`;
}

/** Telefondan gelen profil kimliğinin gerçeği (profilSun tersi). */
export function profilCoz(mod: { readonly acik: boolean }, profiller: readonly string[], gelen: string): string {
  if (!mod.acik) return gelen;
  const m = /^profil-(\d+)$/.exec(gelen);
  return m === null ? gelen : profiller[Number(m[1]) - 1] ?? gelen;
}

/** Artan revizyon (anlık görünümler; telefon eskisini atar). */
export function revizyonSayaci(saat: () => number): () => number {
  let son = 0;
  return () => (son = Math.max(son + 1, saat()));
}

const DURUMLAR = new Set(['aktif', 'gecici', 'beklemede', 'arsiv']);

/** Projenin yaml sıralı profil kimlikleri. */
export function profilListesi(calistir: readonly { id: string }[] | undefined): string[] {
  return (calistir ?? []).map((c) => c.id);
}

/** `ekProfiller`: servisin algıladığı profil sırası (YAML dışı profiller); yoksa yaml sırası. */
export function projeListesiUret(veri: OfisYaml | null, depo: MobilDepo, k: KimlikCevirici, mod: KimlikModu,
  rev: number, ekProfiller?: (projeId: string) => readonly string[] | undefined): ProjeListeYuku {
  const sonIs = new Map<string, { gorevId: string; durum: string; zaman: number }>();
  for (const s of depo.sonIsler()) {
    if (s.projeId !== null && !sonIs.has(s.projeId)) sonIs.set(s.projeId, { gorevId: s.gorevId, durum: s.asama, zaman: s.zaman });
  }
  const projeler = Object.entries(veri?.projeler ?? {}).filter(([id]) => OFIS_ID.test(id)).slice(0, 300).map(([id, p]) => {
    const kurumAdi = veri?.kurumlar[p.kurum]?.ad ?? p.kurum;
    const son = sonIs.get(id);
    const sira = ekProfiller?.(id) ?? profilListesi(p.calistir);
    return {
      id: k.sun('proje', id),
      ad: k.ad('proje', id, p.ad ?? id).slice(0, 120),
      ...(mod.acik ? {} : { kurum: kurumAdi.slice(0, 120) }),
      durum: (DURUMLAR.has(p.durum ?? 'aktif') ? p.durum ?? 'aktif' : 'aktif') as 'aktif',
      profiller: sira.filter((c) => OFIS_ID.test(c)).slice(0, 20).map((c) => profilSun(mod, sira, c)),
      ...(son === undefined ? {} : { sonIs: { gorevId: son.gorevId, durum: son.durum.slice(0, 40), zaman: son.zaman } }),
    };
  });
  const calisanlar = (veri?.calisanlar ?? []).filter((c) => OFIS_ID.test(c.id)).slice(0, 100).map((c) => ({
    id: k.sun('calisan', c.id),
    ad: k.ad('calisan', c.id, c.rol).slice(0, 120),
    saglayici: c.saglayici,
  }));
  return { tur: 'proje.liste', modRev: mod.rev, rev, projeler, calisanlar };
}

/** Coolify gözlemi (m5.ortamlar.coolifyDurumu biçimi). */
export interface CoolifyPaneliOzu {
  panelId: string;
  uygulamalar: readonly { uuid: string; ad: string | null; durum: string; saglik: string }[];
}

const SAGLIK: Record<string, 'iyi' | 'uyari' | 'hata' | 'bilinmiyor'> = {
  saglikli: 'iyi', sagliksiz: 'hata', healthcheck_yok: 'uyari', bilinmiyor: 'bilinmiyor',
};

export function ortamOzetiUret(paneller: readonly CoolifyPaneliOzu[], k: KimlikCevirici, mod: KimlikModu, rev: number,
  simdi: number): OrtamOzetYuku {
  const uygulamalar: OrtamOzetYuku['uygulamalar'] = [];
  for (const p of paneller) {
    for (const u of p.uygulamalar) {
      if (uygulamalar.length >= 200) break;
      uygulamalar.push({
        id: u.uuid.slice(0, 64),
        ad: (mod.acik ? `uygulama ${uygulamalar.length + 1}` : u.ad ?? u.uuid).slice(0, 120),
        panel: (mod.acik ? k.sun('kurum', p.panelId) : p.panelId).slice(0, 64),
        saglik: SAGLIK[u.saglik] ?? 'bilinmiyor',
        durum: u.durum.slice(0, 40),
      });
    }
  }
  return { tur: 'ortam.ozet', modRev: mod.rev, rev, guncellendi: simdi, uygulamalar };
}

export function kayitModuYuku(mod: Pick<KayitModu, 'acik' | 'rev'>): KayitModuYuku {
  return { tur: 'kayit.modu', modRev: mod.rev, acik: mod.acik };
}

/**
 * Proje listesi, ortam özeti, masaüstü iş listesi ve kota özeti için değişim süzgeci. İz: cihaz, modRev ve telefona
 * sunulan içerik; paket revizyonu ve ortam/kota `guncellendi` zamanı hariç. `zorla` değilse aynı iz yeniden gönderilmez; iz ancak
 * gönderim kabul edilince güncellenir.
 */
export function gorunumSuzgeci(yolla: (y: MacYuk) => Promise<string | null>) {
  let son: string | null = null;
  return async (yuk: SuzulenYuk, cihazId: string | null, zorla: boolean): Promise<string | null> => {
    // Kota kullanımı kesirli: kanonik yalnız tamsayı kabul eder, iz sabit alan sırasıyla JSON'dur.
    const iz = yuk.tur === 'kota.ozet' ? JSON.stringify({ ...yuk, rev: 0, guncellendi: 0, c: cihazId })
      : kanonik(yuk.tur === 'ortam.ozet' ? { ...yuk, rev: 0, guncellendi: 0, c: cihazId } : { ...yuk, rev: 0, c: cihazId });
    if (!zorla && iz === son) return null;
    const r = await yolla(yuk);
    if (r !== null) son = iz;
    return r;
  };
}
