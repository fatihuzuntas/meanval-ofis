// Etkin şema varsayılanlarını çözer ve onay gerektiren alanları eski değerle maskeler.
import { IlanHazirKaynakSemasi, OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { VARSAYILAN_ILAN_KONU } from './ilanOnayi.js';

export type FarkYolu = readonly (string | number)[];

export type MaskeHedefi = {
  yol: FarkYolu;
  onceki: unknown;
};

function duzNesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

function dizgeDizisi(deger: unknown): string[] {
  return Array.isArray(deger) ? deger.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * Karşılaştırmadan önce güvenlik/gizlilik açısından anlamlı şema varsayılanlarını
 * çözerek etkin değer ağacı üretir (anahtar silinerek varsayılanın açılması yakalanır).
 */
export function etkinDegerleriCoz(veri: OfisYaml): Record<string, unknown> {
  const kopya = structuredClone(veri) as Record<string, unknown>;
  const kalkanVarsayilan = veri.kalkan?.varsayilan ?? 'acik';
  // Tarayıcı yalnız hesabı Chrome cihazına eşli Claude çalışanında açılır; diğerlerine anahtar eklenmez.
  const tarayiciEtkin = (x: { saglayici: string; hesap: string; tarayici?: string | undefined }) => {
    if (x.saglayici !== 'claude') return {};
    const hesap = veri.hesaplar?.find((h) => h.id === x.hesap && h.saglayici === 'claude');
    return { tarayici: hesap?.chromeCihazi === undefined ? 'kapali' : (x.tarayici ?? 'serbest') };
  };

  kopya.kalkan = {
    ...(veri.kalkan ?? {}),
    varsayilan: kalkanVarsayilan,
    ekKomutlar: veri.kalkan?.ekKomutlar ?? [],
    cikar: veri.kalkan?.cikar ?? [],
    disMcp: veri.kalkan?.disMcp ?? [],
  };

  if (veri.calisanlar) {
    kopya.calisanlar = veri.calisanlar.map((c) => ({
      ...structuredClone(c),
      kalkan: c.kalkan ?? kalkanVarsayilan,
      erisim: c.erisim ?? 'tam',
      kapaliMcp: c.kapaliMcp ?? [],
      ...tarayiciEtkin(c),
    }));
  }

  if (veri.projeler) {
    const yeniProjeler: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [projeId, p] of Object.entries(veri.projeler)) {
      const projeKopya: Record<string, unknown> = {
        ...structuredClone(p),
        hassas: p.hassas ?? false,
      };
      if (p.sorumlu) {
        projeKopya.sorumlu = {
          ...structuredClone(p.sorumlu),
          kalkan: p.sorumlu.kalkan ?? kalkanVarsayilan,
          erisim: p.sorumlu.erisim ?? 'tam',
          kapaliMcp: p.sorumlu.kapaliMcp ?? [],
          ...tarayiciEtkin(p.sorumlu),
        };
      }
      yeniProjeler[projeId] = projeKopya;
    }
    kopya.projeler = yeniProjeler;
  }

  kopya.telegram = {
    ...(veri.telegram ?? {}),
    etkin: veri.telegram?.etkin ?? false,
    dugmeYaniti: veri.telegram?.dugmeYaniti ?? false,
    gelenKomutlar: veri.telegram?.gelenKomutlar ?? false,
    olaylar: veri.telegram?.olaylar ?? [],
  };

  if (veri.crm) {
    kopya.crm = {
      ...structuredClone(veri.crm),
      yazmaVarsayilani: veri.crm.yazmaVarsayilani ?? 'taslak',
    };
  }

  if (veri.kisisel) {
    const kisiselKopya: Record<string, unknown> = structuredClone(veri.kisisel);
    if (veri.kisisel.ilac) {
      kisiselKopya.ilac = {
        ...structuredClone(veri.kisisel.ilac),
        telegram: veri.kisisel.ilac.telegram ?? 'dugmeli',
        macBildirimdeAd: veri.kisisel.ilac.macBildirimdeAd ?? false,
        kayitModunda: veri.kisisel.ilac.kayitModunda ?? 'gonder',
      };
    }
    if (veri.kisisel.takvim) {
      kisiselKopya.takvim = {
        ...structuredClone(veri.kisisel.takvim),
        telegramVarsayilan: veri.kisisel.takvim.telegramVarsayilan ?? 'saat',
        googleIstemciId: veri.kisisel.takvim.googleIstemciId ?? '',
      };
    }
    if (veri.kisisel.notlar) {
      kisiselKopya.notlar = {
        ...structuredClone(veri.kisisel.notlar),
        telegram: veri.kisisel.notlar.telegram ?? 'sayi',
      };
    }
    if (veri.kisisel.ilan) {
      // Etkin modülde yazılmamış hesap tarama servisindeki kuralla çözülür: sıra ya da Chrome eşi değişince fark çıkar.
      const claude = veri.hesaplar?.filter((h) => h.saglayici === 'claude') ?? [];
      const ortuk = veri.kisisel.ilan.etkin ? (claude.find((h) => h.chromeCihazi !== undefined) ?? claude[0])?.id : undefined;
      const hesap = veri.kisisel.ilan.hesap ?? ortuk;
      kisiselKopya.ilan = {
        ...structuredClone(veri.kisisel.ilan),
        ...(hesap === undefined ? {} : { hesap }),
        konu: veri.kisisel.ilan.konu ?? VARSAYILAN_ILAN_KONU,
        kaynaklar: veri.kisisel.ilan.kaynaklar ?? [...IlanHazirKaynakSemasi.options],
        sirketler: veri.kisisel.ilan.sirketler ?? [],
      };
    }
    kopya.kisisel = kisiselKopya;
  }

  return kopya;
}

function eklenenleriAyikla(eski: unknown, yeni: unknown): string[] {
  const eskiKume = new Set(dizgeDizisi(eski));
  return dizgeDizisi(yeni).filter((x) => eskiKume.has(x));
}

function cikarilanlariGeriEkle(eski: unknown, yeni: unknown): string[] {
  const sonuc = [...dizgeDizisi(yeni)];
  const mevcut = new Set(sonuc);
  for (const oge of dizgeDizisi(eski)) {
    if (!mevcut.has(oge)) {
      sonuc.push(oge);
      mevcut.add(oge);
    }
  }
  return sonuc;
}

function nesneYolunaYaz(kok: Record<string, unknown>, yol: FarkYolu, deger: unknown): void {
  if (yol.length === 0) return;
  let hedef: Record<string, unknown> = kok;
  for (let i = 0; i < yol.length - 1; i += 1) {
    const parca = String(yol[i]);
    const sonraki = Object.hasOwn(hedef, parca) ? hedef[parca] : undefined;
    if (!duzNesneMi(sonraki)) {
      if (deger === undefined) return;
      const yeniNesne: Record<string, unknown> = {};
      hedef[parca] = yeniNesne;
      hedef = yeniNesne;
    } else {
      hedef = sonraki;
    }
  }
  const son = String(yol[yol.length - 1]);
  if (deger === undefined) {
    delete hedef[son];
  } else {
    hedef[son] = structuredClone(deger);
  }
}

function idIleBul<T extends { id: string }>(liste: readonly T[] | undefined, id: string): T | undefined {
  return liste?.find((oge) => oge.id === id);
}

function tekMaskeUygula(
  maskeli: Record<string, unknown>,
  onayli: OfisYaml | null,
  hedef: MaskeHedefi,
): void {
  const { yol, onceki } = hedef;

  // 1. Coolify paneli: yeni eklenen panel kaldırılır, mevcut panelde alan geri alınır.
  if (yol.length === 4 && yol[0] === 'ortamlar' && yol[1] === 'coolify') {
    const panelId = String(yol[2]);
    const alan = String(yol[3]);
    const ortamlar = duzNesneMi(maskeli.ortamlar) ? maskeli.ortamlar : null;
    if (!ortamlar || !Array.isArray(ortamlar.coolify)) return;
    const onayliPanel = idIleBul(onayli?.ortamlar?.coolify, panelId);
    if (!onayliPanel) {
      ortamlar.coolify = ortamlar.coolify.filter(
        (p) => !(duzNesneMi(p) && p.id === panelId),
      );
      return;
    }
    const hedefPanel = ortamlar.coolify.find((p) => duzNesneMi(p) && p.id === panelId);
    if (duzNesneMi(hedefPanel)) {
      const eskiDeger = (onayliPanel as Record<string, unknown>)[alan];
      if (eskiDeger === undefined) delete hedefPanel[alan];
      else hedefPanel[alan] = structuredClone(eskiDeger);
    }
    return;
  }

  // 2. Çalışan alanları (kalkan, erisim, kapaliMcp)
  if (yol.length === 3 && yol[0] === 'calisanlar') {
    const calisanId = String(yol[1]);
    const alan = String(yol[2]);
    if (!Array.isArray(maskeli.calisanlar)) return;
    const hedefCalisan = maskeli.calisanlar.find((c) => duzNesneMi(c) && c.id === calisanId);
    if (!duzNesneMi(hedefCalisan)) return;
    const onayliCalisan = idIleBul(onayli?.calisanlar, calisanId);

    if (alan === 'projeler') {
      hedefCalisan.projeler = structuredClone(onceki ?? []);
      return;
    }
    if (alan === 'kapaliMcp') {
      hedefCalisan.kapaliMcp = cikarilanlariGeriEkle(onceki, hedefCalisan.kapaliMcp);
      return;
    }
    if (!onayliCalisan || (alan === 'tarayici' && onceki === undefined)) {
      if (alan === 'kalkan') hedefCalisan.kalkan = 'acik';
      else if (alan === 'erisim') hedefCalisan.erisim = 'aracsiz';
      else if (alan === 'tarayici') hedefCalisan.tarayici = 'kapali';
      return;
    }
    if (onceki !== undefined) hedefCalisan[alan] = structuredClone(onceki);
    return;
  }

  // 3. Proje çalıştırma profili komutu ve telefondan başlatma işareti
  if (yol.length === 5 && yol[0] === 'projeler' && yol[2] === 'calistir' && (yol[4] === 'komut' || yol[4] === 'uzaktanGuvenli')) {
    const projeId = String(yol[1]);
    const profilId = String(yol[3]);
    const projeler = duzNesneMi(maskeli.projeler) ? maskeli.projeler : null;
    const proje = projeler && Object.hasOwn(projeler, projeId) ? projeler[projeId] : null;
    if (!duzNesneMi(proje) || !Array.isArray(proje.calistir)) return;
    const onayliProje =
      onayli?.projeler && Object.hasOwn(onayli.projeler, projeId) ? onayli.projeler[projeId] : undefined;
    const onayliProfil = idIleBul(onayliProje?.calistir, profilId);
    if (!onayliProfil) {
      proje.calistir = proje.calistir.filter((p) => !(duzNesneMi(p) && p.id === profilId));
      return;
    }
    const hedefProfil = proje.calistir.find((p) => duzNesneMi(p) && p.id === profilId);
    if (!duzNesneMi(hedefProfil)) return;
    if (yol[4] === 'komut') hedefProfil.komut = onayliProfil.komut;
    else if (onayliProfil.uzaktanGuvenli === undefined) delete hedefProfil.uzaktanGuvenli;
    else hedefProfil.uzaktanGuvenli = onayliProfil.uzaktanGuvenli;
    return;
  }

  // 4. Proje sorumlusu alanları (kalkan, erisim, kapaliMcp)
  if (yol.length === 4 && yol[0] === 'projeler' && yol[2] === 'sorumlu') {
    const projeId = String(yol[1]);
    const alan = String(yol[3]);
    const projeler = duzNesneMi(maskeli.projeler) ? maskeli.projeler : null;
    const proje = projeler && Object.hasOwn(projeler, projeId) ? projeler[projeId] : null;
    const sorumlu = duzNesneMi(proje) && duzNesneMi(proje.sorumlu) ? proje.sorumlu : null;
    if (!sorumlu) return;
    if (alan === 'kapaliMcp') {
      sorumlu.kapaliMcp = cikarilanlariGeriEkle(onceki, sorumlu.kapaliMcp);
      return;
    }
    if (onceki === undefined) {
      if (alan === 'kalkan') sorumlu.kalkan = 'acik';
      else if (alan === 'erisim') sorumlu.erisim = 'aracsiz';
      else if (alan === 'tarayici') sorumlu.tarayici = 'kapali';
      return;
    }
    sorumlu[alan] = structuredClone(onceki);
    return;
  }

  // 5. Küme listeleri (eklemeyi veya çıkarmayı geri al)
  if (yol.length === 2 && yol[0] === 'telegram' && yol[1] === 'olaylar') {
    const telegram = duzNesneMi(maskeli.telegram) ? maskeli.telegram : null;
    if (telegram) telegram.olaylar = eklenenleriAyikla(onceki, telegram.olaylar);
    return;
  }
  if (yol.length === 2 && yol[0] === 'kalkan' && yol[1] === 'cikar') {
    const kalkan = duzNesneMi(maskeli.kalkan) ? maskeli.kalkan : null;
    if (kalkan) kalkan.cikar = eklenenleriAyikla(onceki, kalkan.cikar);
    return;
  }
  if (yol.length === 2 && yol[0] === 'kalkan' && (yol[1] === 'ekKomutlar' || yol[1] === 'disMcp')) {
    const kalkan = duzNesneMi(maskeli.kalkan) ? maskeli.kalkan : { varsayilan: 'acik' };
    kalkan[yol[1]] = cikarilanlariGeriEkle(onceki, kalkan[yol[1]]);
    maskeli.kalkan = kalkan;
    return;
  }

  // 6. Onaysız CRM bloğu silinir, sonraki maskeler bloğu yeniden kurmaz.
  if (yol[0] === 'crm' && !onayli?.crm) {
    delete maskeli.crm;
    return;
  }
  // Onaysız mobil bloğu da silinir; zorunlu alanı tek tek silmek şemayı düşürürdü.
  if (yol[0] === 'mobil' && !onayli?.mobil) {
    delete maskeli.mobil;
    return;
  }
  if (yol.length === 3 && yol[0] === 'kisisel' && yol[1] === 'ilac' && yol[2] === 'telegram' && onceki === undefined) {
    nesneYolunaYaz(maskeli, yol, 'kapali');
    return;
  }
  if (yol.length === 3 && yol[0] === 'kisisel' && yol[2] === 'etkin' && onceki === undefined) {
    const modul = String(yol[1]);
    const kisisel = duzNesneMi(maskeli.kisisel) ? maskeli.kisisel : null;
    if (kisisel && Object.hasOwn(kisisel, modul) && duzNesneMi(kisisel[modul])) {
      (kisisel[modul] as Record<string, unknown>).etkin = false;
    }
    return;
  }
  if (yol.length === 3 && yol[0] === 'hesaplar' && yol[2] === 'home' && Array.isArray(maskeli.hesaplar)) {
    const hesap = maskeli.hesaplar.find((oge: unknown) => duzNesneMi(oge) && oge.id === yol[1]);
    if (duzNesneMi(hesap)) hesap.home = onceki ?? 'varsayilan';
    return;
  }
  if (yol.length === 3 && yol[0] === 'hesaplar' && yol[2] === 'chromeCihazi' && Array.isArray(maskeli.hesaplar)) {
    const hesap = maskeli.hesaplar.find((oge: unknown) => duzNesneMi(oge) && oge.id === yol[1]);
    if (!duzNesneMi(hesap)) return;
    if (onceki === undefined) delete hesap.chromeCihazi;
    else hesap.chromeCihazi = onceki;
    return;
  }
  if (yol.length === 2 && yol[0] === 'rutinler' && Array.isArray(maskeli.rutinler)) {
    maskeli.rutinler = maskeli.rutinler.filter((oge: unknown) => !(duzNesneMi(oge) && oge.id === yol[1]));
    return;
  }
  // Var olan rutinin alanı onaylı değere döner; onaylı rutin yoksa rutin hiç açılmaz.
  if (yol.length === 3 && yol[0] === 'rutinler' && Array.isArray(maskeli.rutinler)) {
    const onayliRutin = idIleBul(onayli?.rutinler, String(yol[1])) as Record<string, unknown> | undefined;
    const rutin = maskeli.rutinler.find((oge: unknown) => duzNesneMi(oge) && oge.id === yol[1]);
    if (!duzNesneMi(rutin)) return;
    if (!onayliRutin) rutin.etkin = false;
    else if (onayliRutin[String(yol[2])] === undefined) delete rutin[String(yol[2])];
    else rutin[String(yol[2])] = structuredClone(onayliRutin[String(yol[2])]);
    return;
  }

  if (yol.length === 3 && yol[0] === 'kisisel' && yol[1] === 'ilan' && yol[2] === 'kaynaklar') {
    const kisisel = duzNesneMi(maskeli.kisisel) ? maskeli.kisisel : null;
    const ilan = kisisel && duzNesneMi(kisisel.ilan) ? kisisel.ilan : null;
    if (ilan) ilan.kaynaklar = eklenenleriAyikla(onceki, ilan.kaynaklar ?? IlanHazirKaynakSemasi.options);
    return;
  }
  if (yol.length === 5 && yol[0] === 'kisisel' && yol[1] === 'ilan' && yol[2] === 'sirketler' && yol[4] === 'adres') {
    const sirketId = String(yol[3]);
    const kisisel = duzNesneMi(maskeli.kisisel) ? maskeli.kisisel : null;
    const ilan = kisisel && duzNesneMi(kisisel.ilan) ? kisisel.ilan : null;
    if (!ilan || !Array.isArray(ilan.sirketler)) return;
    const onayliSirket = idIleBul(onayli?.kisisel?.ilan?.sirketler, sirketId);
    if (!onayliSirket) {
      ilan.sirketler = ilan.sirketler.filter((s) => !(duzNesneMi(s) && s.id === sirketId));
      return;
    }
    const hedefSirket = ilan.sirketler.find((s) => duzNesneMi(s) && s.id === sirketId);
    if (duzNesneMi(hedefSirket)) hedefSirket.adres = onayliSirket.adres;
    return;
  }

  // 7. Genel nesne yolu
  nesneYolunaYaz(maskeli, yol, onceki);
}

/**
 * Kısmi sıcak yükleme: onay gerektiren alanları onaylı değerle maskeler,
 * serbest alanlar yeni değerleriyle korunur. Sonuç şemadan geçmezse onaylıya döner.
 */
export function onayliIleMaskele(
  onayli: OfisYaml,
  yeni: OfisYaml,
  onayGerekli: readonly MaskeHedefi[],
): OfisYaml {
  const maskeli = structuredClone(yeni) as Record<string, unknown>;
  for (const hedef of onayGerekli) {
    tekMaskeUygula(maskeli, onayli, hedef);
  }
  const sonuc = OfisYamlSemasi.safeParse(maskeli);
  return sonuc.success ? sonuc.data : structuredClone(onayli);
}

/**
 * İlk kurulumda tespit edilen riskli alanları güvenli varsayılanlarla maskeler.
 */
export function ilkKurulumMaskele(
  veri: OfisYaml,
  riskler: readonly MaskeHedefi[],
): OfisYaml | null {
  const maskeli = structuredClone(veri) as Record<string, unknown>;
  for (const hedef of riskler) {
    tekMaskeUygula(maskeli, null, hedef);
  }
  const sonuc = OfisYamlSemasi.safeParse(maskeli);
  return sonuc.success ? sonuc.data : null;
}
