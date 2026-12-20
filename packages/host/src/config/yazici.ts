// Yorum ve sıra korumalı, dosya bazlı mutex'li atomik ofis.yaml yazıcısı (plan §4.3, v4 §26.1, §26.3).
import { createHash, randomBytes } from 'node:crypto';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { LineCounter, parseDocument, type Document } from 'yaml';
import {
  OfisYamlSemasi,
  type KurumTanimi,
  type OfisYaml,
  type ProjeDurumu,
  type ProjeTanimi,
} from '@ofis/contracts';
import { akisBloklariniKoru } from './akisKorumasi.js';
import { dugumuGuncelle, maskeliBelgeHazirla } from './belgeMaskesi.js';

export type ConfigYazimHataKodu =
  | 'dis_duzenleme_bekliyor'
  | 'sozdizimi_hatasi'
  | 'sema_hatasi'
  | 'bulunamadi'
  | 'yinelenen';

export type YazimHatasiDetayi = {
  yol: string;
  mesaj: string;
  satir?: number;
  sutun?: number;
};

export class ConfigYazimHatasi extends Error {
  readonly hatalar: ReadonlyArray<YazimHatasiDetayi>;
  readonly kod: ConfigYazimHataKodu | undefined;

  constructor(
    mesaj: string,
    hatalar: ReadonlyArray<YazimHatasiDetayi> = [],
    kod?: ConfigYazimHataKodu,
  ) {
    super(mesaj);
    this.name = 'ConfigYazimHatasi';
    this.hatalar = hatalar;
    this.kod = kod;
  }
}

export type YazimSonucu = {
  dosyaYolu: string;
  icerik: string;
  ozet: string;
  veri: OfisYaml;
};

export type TemelOzetSaglayici = () => string | null;
type ReddedilenTemelAl = () => { ozet: string; veri: OfisYaml } | null;
type YazimKaniti = { ozet: string; temelOzet: string | null };

export function icerikOzetiHesapla(icerik: string): string {
  return createHash('sha256').update(icerik, 'utf8').digest('hex');
}

async function atomikYaz(dosyaYolu: string, icerik: string): Promise<void> {
  const dizin = dirname(dosyaYolu);
  const ad = basename(dosyaYolu);
  const geciciYol = join(dizin, `.${ad}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`);

  let kol: Awaited<ReturnType<typeof open>> | null = null;
  try {
    kol = await open(geciciYol, 'wx', 0o600);
    await kol.chmod(0o600);
    await kol.writeFile(icerik, 'utf8');
    await kol.sync();
    await kol.close();
    kol = null;
    await rename(geciciYol, dosyaYolu);
  } catch (hata) {
    if (kol) {
      await kol.close().catch(() => {});
    }
    await unlink(geciciYol).catch(() => {});
    throw hata;
  }
}

function temizNesne<T extends Record<string, unknown>>(nesne: T): Record<string, unknown> {
  const sonuc: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(nesne)) {
    if (v !== undefined) {
      sonuc[k] = v;
    }
  }
  return sonuc;
}

function hataKonumuCikar(
  hata: unknown,
  satirSayaci: LineCounter,
): { satir?: number; sutun?: number } {
  if (typeof hata === 'object' && hata !== null) {
    const h = hata as { linePos?: ReadonlyArray<{ line: number; col: number }>; pos?: ReadonlyArray<number> };
    const ilk = h.linePos?.[0];
    if (ilk) return { satir: ilk.line, sutun: ilk.col };
    const bas = h.pos?.[0];
    if (typeof bas === 'number') {
      const konum = satirSayaci.linePos(bas);
      return { satir: konum.line, sutun: konum.col };
    }
  }
  return {};
}

function guvenliYamlHataMesaji(
  dosyaYolu: string,
  aciklama: string,
  konum: { satir?: number; sutun?: number },
): string {
  const konumMetni =
    konum.satir !== undefined
      ? ` (satır ${konum.satir}${konum.sutun !== undefined ? `, sütun ${konum.sutun}` : ''})`
      : '';
  return `${dosyaYolu}: ${aciklama}${konumMetni}`;
}

/**
 * ofis.yaml dosyasını YAML Document API ile yorum ve anahtar sırasını koruyarak
 * Dosya başına yazımları sıralar ve yalnız son tamamlanan yazımın kanıtını tutar.
 */
export class ConfigYazici {
  private sonDosya: string | undefined;
  private readonly sonYazimlar = new Map<string, YazimKaniti>();
  private readonly kuyruklar = new Map<string, Promise<unknown>>();
  private readonly temeller = new Map<string, { ozetAl: TemelOzetSaglayici; reddedilenAl?: ReddedilenTemelAl }>();
  private readonly genelTemelOzetAl: ((dosyaYolu: string) => string | null) | undefined;

  constructor(secenekler?: { temelOzetAl?: (dosyaYolu: string) => string | null }) {
    this.genelTemelOzetAl = secenekler?.temelOzetAl;
  }

  temelOzetSaglayiciBagla(dosyaYolu: string, ozetAl: TemelOzetSaglayici, reddedilenAl?: ReddedilenTemelAl): void {
    this.temeller.set(resolve(dosyaYolu), { ozetAl, ...(reddedilenAl ? { reddedilenAl } : {}) });
  }

  sonYazimOzeti(dosyaYolu = this.sonDosya): string | null {
    return dosyaYolu === undefined ? null : (this.sonYazimlar.get(resolve(dosyaYolu))?.ozet ?? null);
  }

  kendiYazimiMi(icerik: string): boolean {
    return this.ozetKendiYazimiMi(icerikOzetiHesapla(icerik));
  }

  ozetKendiYazimiMi(ozet: string): boolean {
    return this.sonYazimOzeti() === ozet;
  }

  ozetTuket(ozet: string, dosyaYolu = this.sonDosya, temelOzet?: string): boolean {
    if (dosyaYolu === undefined) return false;
    const yol = resolve(dosyaYolu);
    const kanit = this.sonYazimlar.get(yol);
    if (kanit?.ozet !== ozet || (temelOzet !== undefined && kanit.temelOzet !== temelOzet)) return false;
    return this.sonYazimlar.delete(yol);
  }

  dosyadaSirala<T>(dosyaYolu: string, is: () => Promise<T>): Promise<T> {
    const anahtar = resolve(dosyaYolu);
    const onceki = this.kuyruklar.get(anahtar) ?? Promise.resolve();
    const sonraki = onceki.then(is, is);
    const temizlik = sonraki.then(
      () => {
        if (this.kuyruklar.get(anahtar) === temizlik) this.kuyruklar.delete(anahtar);
      },
      () => {
        if (this.kuyruklar.get(anahtar) === temizlik) this.kuyruklar.delete(anahtar);
      },
    );
    this.kuyruklar.set(anahtar, temizlik);
    return sonraki;
  }

  async belgeGuncelle(
    dosyaYolu: string,
    duzenleyici: (doc: Document) => void,
    secenekler?: { beklenenOzet?: string },
  ): Promise<YazimSonucu> {
    return this.dosyadaSirala(dosyaYolu, async () => {
      const mevcutIcerik = await readFile(dosyaYolu, 'utf8');
      const diskOzeti = icerikOzetiHesapla(mevcutIcerik);
      const anahtar = resolve(dosyaYolu);
      const bagli = this.temeller.get(anahtar);
      const acikOzet = secenekler?.beklenenOzet;
      const temelOzet = bagli ? bagli.ozetAl() : (acikOzet ?? this.genelTemelOzetAl?.(dosyaYolu) ?? null);
      const sonYazim = this.sonYazimlar.get(anahtar);
      const icYazim = sonYazim?.ozet === diskOzeti && sonYazim.temelOzet === temelOzet;
      const reddedilen = bagli?.reddedilenAl?.();
      const maske = reddedilen?.ozet === diskOzeti ? reddedilen.veri : null;
      const bagliTemelGecerli = !bagli || temelOzet !== null;
      const beklenenEslesir = acikOzet === undefined || acikOzet === diskOzeti || acikOzet === temelOzet;
      const guvenilirIcerik = temelOzet === null || diskOzeti === temelOzet || icYazim || maske !== null;
      if (!bagliTemelGecerli || !beklenenEslesir || !guvenilirIcerik) {
        throw new ConfigYazimHatasi(
          'Diskte onaylanmamış dış düzenleme olduğu için yazım reddedildi',
          [{ yol: '$', mesaj: 'dis_duzenleme_bekliyor' }],
          'dis_duzenleme_bekliyor',
        );
      }

      const satirSayaci = new LineCounter();
      let doc: Document = parseDocument(mevcutIcerik, { lineCounter: satirSayaci, uniqueKeys: true });

      if (doc.errors.length > 0) {
        throw new ConfigYazimHatasi(
          'Mevcut YAML dosyası sözdizimi hatası içerdiği için güncellenemedi',
          doc.errors.map((e) => {
            const konum = hataKonumuCikar(e, satirSayaci);
            return {
              yol: '$',
              mesaj: guvenliYamlHataMesaji(dosyaYolu, 'YAML sözdizimi hatası', konum),
              ...konum,
            };
          }),
          'sozdizimi_hatasi',
        );
      }

      if (maske) {
        let maskeli: Document | null = null;
        try { maskeli = maskeliBelgeHazirla(doc, maske); } catch { /* Güvenli hata aşağıda verilir. */ }
        if (!maskeli) {
          throw new ConfigYazimHatasi('Reddedilen düzenleme güvenli biçimde maskelenemedi', [], 'sema_hatasi');
        }
        doc = maskeli;
      }
      akisBloklariniKoru(doc, mevcutIcerik);
      duzenleyici(doc);

      let jsDeger: unknown;
      try {
        jsDeger = doc.toJS();
      } catch (hata) {
        const konum = hataKonumuCikar(hata, satirSayaci);
        throw new ConfigYazimHatasi(
          'Güncellenen YAML belgesi çözümlenemedi',
          [{ yol: '$', mesaj: guvenliYamlHataMesaji(dosyaYolu, 'YAML çözümleme hatası', konum), ...konum }],
          'sozdizimi_hatasi',
        );
      }

      const dogrulama = OfisYamlSemasi.safeParse(jsDeger);
      if (!dogrulama.success) {
        const hatalar: YazimHatasiDetayi[] = dogrulama.error.issues.map((sorun) => ({
          yol: sorun.path.length > 0 ? sorun.path.join('.') : '$',
          mesaj: sorun.message,
        }));
        throw new ConfigYazimHatasi('Güncellenen yapılandırma şema doğrulamasından geçmedi', hatalar, 'sema_hatasi');
      }

      const yeniIcerik = doc.toString();
      const ozet = icerikOzetiHesapla(yeniIcerik);
      await atomikYaz(dosyaYolu, yeniIcerik);
      this.sonYazimlar.set(anahtar, { ozet, temelOzet });
      this.sonDosya = anahtar;

      return { dosyaYolu, icerik: yeniIcerik, ozet, veri: dogrulama.data };
    });
  }

  async projeDurumuDegistir(
    dosyaYolu: string,
    projeId: string,
    durum: ProjeDurumu,
    secenekler?: { geciciBitis?: string | null; beklenenOzet?: string },
  ): Promise<YazimSonucu> {
    return this.belgeGuncelle(
      dosyaYolu,
      (doc) => {
        if (!doc.hasIn(['projeler', projeId])) {
          throw new ConfigYazimHatasi(
            `Proje bulunamadı: "${projeId}"`,
            [{ yol: `projeler.${projeId}`, mesaj: 'Proje tanımlı değil' }],
            'bulunamadi',
          );
        }
        dugumuGuncelle(doc, ['projeler', projeId, 'durum'], durum);
        if (secenekler?.geciciBitis === null) {
          doc.deleteIn(['projeler', projeId, 'geciciBitis']);
        } else if (typeof secenekler?.geciciBitis === 'string') {
          dugumuGuncelle(doc, ['projeler', projeId, 'geciciBitis'], secenekler.geciciBitis);
        }
      },
      secenekler?.beklenenOzet !== undefined ? { beklenenOzet: secenekler.beklenenOzet } : undefined,
    );
  }

  async projeEkle(
    dosyaYolu: string,
    projeId: string,
    proje: ProjeTanimi,
    secenekler?: { beklenenOzet?: string },
  ): Promise<YazimSonucu> {
    return this.belgeGuncelle(
      dosyaYolu,
      (doc) => {
        if (doc.hasIn(['projeler', projeId])) {
          throw new ConfigYazimHatasi(
            `Proje zaten tanımlı: "${projeId}"`,
            [{ yol: `projeler.${projeId}`, mesaj: 'Yinelenen proje kimliği' }],
            'yinelenen',
          );
        }
        doc.setIn(['projeler', projeId], temizNesne(proje));
      },
      secenekler,
    );
  }

  async kurumEkle(
    dosyaYolu: string,
    kurumId: string,
    kurum: KurumTanimi,
    secenekler?: { beklenenOzet?: string },
  ): Promise<YazimSonucu> {
    return this.belgeGuncelle(
      dosyaYolu,
      (doc) => {
        if (doc.hasIn(['kurumlar', kurumId])) {
          throw new ConfigYazimHatasi(
            `Kurum zaten tanımlı: "${kurumId}"`,
            [{ yol: `kurumlar.${kurumId}`, mesaj: 'Yinelenen kurum kimliği' }],
            'yinelenen',
          );
        }
        doc.setIn(['kurumlar', kurumId], temizNesne(kurum));
      },
      secenekler,
    );
  }
}
