// Çıkış hattı: sokete giden her RPC yanıtı, hata ve abonelik çerçevesi buradan geçer.
// Sıra: modRev → (kayıt modu açıksa) gövde boşaltma + sunum() → redactDerin. Süzgeç hata verirse
// fail-closed. Sözlük yüklenmemişse mod açıkken ad içerebilen çıkış verilmez.
import {
  KayitliOlaySemasi,
  kosuOlayTuruMu,
  OlayCercevesiSemasi,
  redact,
  redactDerin,
  sunum,
  takmaAdUygulayici,
  YanitSemasi,
  type KayitliOlay,
  type OlayCercevesi,
  type SahneKimlikTuru,
  type SahneSunumAraclari,
  type SonucSozlesmesi,
  type Yanit,
} from '@ofis/contracts';
import type { KayitModu, ModAnligi } from './kayitModu.js';

/** modRev eklenmemiş yanıt. */
export type YanitGovdesi =
  | { id: string; ok: true; result: unknown }
  | { id: string | null; ok: false; hata: { kod: string; mesaj: string } };

export type CikisMesaji =
  | {
      tur: 'yanit';
      yanit: YanitGovdesi;
      baslangic: ModAnligi;
      /** Sonuç sözleşmesi serbest metin taşımıyor (rpc `adIcermez`): sözlüksüz de çıkabilir. */
      adIcermez?: boolean;
      /** Sözleşmenin yapı bilen kayıt modu sunumu (rpc `sunum`): alan adı ve enum değerleri korunur. */
      sunum?: SonucSozlesmesi['sunum'];
    }
  | { tur: 'olay'; abonelikId: string; olay: KayitliOlay };

export const SUZGEC_HATASI = { kod: 'ic_hata', mesaj: 'Çıkış süzgeci başarısız' } as const;

// Her olayda korunan, tipi denetlenen protokol alanları (imleç ve tür bozulmasın).
const TABAN_ALANLAR = ['id', 'type', 'ts'] as const;
// Yalnız sıkı şemalı koşu olaylarında geri konan alanlar: enum'lar şemayla, kimlikler
// değer düzeyinde redaksiyonla denetlenir. Ofis olaylarında (gevşek şema) hiçbiri geri konmaz.
const KOSU_ENUM_ALANLARI = ['provider', 'phase', 'kind', 'status', 'tur'] as const;
const KOSU_KIMLIK_ALANLARI = ['runId', 'sessionId', 'reqId'] as const;
const KOSU_SAYI_ALANLARI = ['seq'] as const;
// Kayıt modunda sahne sunumuyla aynı takma kimliği alan olay alanları (sahne karakter/proje eşleşmesi korunur).
const OLAY_KIMLIK_ALANLARI: Readonly<Record<string, SahneKimlikTuru>> = {
  calisanId: 'calisan', hedefCalisanId: 'calisan', projeId: 'proje',
};

/**
 * Kayıt modunda koşu olayının boşaltılan gövdeleri (plan §8.5: rapor/diff/log gövdesi, dosya/komut adı).
 * Değer, alanın şemadaki boş karşılığıdır (dizi alan boş diziye iner, çerçeve şemadan geçer).
 */
const KAYIT_MODU_BOS_ALANLAR: Readonly<Record<string, Readonly<Record<string, string | readonly never[]>>>> = {
  text: { text: '' },
  reasoning: { text: '' },
  done: { rapor: '', reddedilenler: [] },
  tool_use: { ad: '', ozet: '', akisAdi: '' },
  waiting_permission: { ozet: '' },
  error: { mesaj: '' },
  bilgi: { metin: '' },
};

/**
 * Kayıt modunda ofis olayında kalan alanlar (izin listesi, fail-closed): kimlik ve durum türünden
 * ilkel değerler. Gövde, rapor, ad, nesne ve dizi taşıyan her alan düşer; kalan dizgeler yine
 * sunum() + redact'tan geçer. Yeni modül olayı ekranda ek alan isterse buraya bilinçli eklenir.
 */
export const KAYIT_MODU_OFIS_ALANLARI: ReadonlySet<string> = new Set([
  'id', 'type', 'ts', 'modRev',
  'gorevId', 'adimId', 'calisanId', 'projeId', 'kurumId', 'runId', 'reqId', 'onayId', 'eylemId',
  'oturumId', 'outboxId', 'durum', 'status', 'tur', 'faz', 'asama', 'sayi', 'adet',
  // M7 sahne: teslim hedefi (proje sorumlusu = proje kimliği, sunum'dan geçer) ve ziyaretçi sağlayıcısı (enum).
  'hedefCalisanId', 'saglayici',
  // Koşu uyarısı: sabit metin ("N eylem onay bekliyor"), ad içermez.
  'uyari',
]);

/**
 * Tek çıkış fonksiyonu. Yanıt her zaman döner (süzgeç hatasında içeriksiz hata yanıtı);
 * olay çerçevesi süzülemezse `null` döner ve gönderilmez.
 */
export function cikisaHazirla(mesaj: { tur: 'yanit' } & CikisMesaji, mod: KayitModu): Yanit;
export function cikisaHazirla(mesaj: { tur: 'olay' } & CikisMesaji, mod: KayitModu): OlayCercevesi | null;
export function cikisaHazirla(mesaj: CikisMesaji, mod: KayitModu): Yanit | OlayCercevesi | null;
export function cikisaHazirla(mesaj: CikisMesaji, mod: KayitModu): Yanit | OlayCercevesi | null {
  if (mesaj.tur === 'yanit') return yanitHazirla(mesaj.yanit, mesaj.baslangic, mod, mesaj.adIcermez === true, mesaj.sunum);
  return cerceveHazirla(mesaj.abonelikId, mesaj.olay, mod);
}

function yanitHazirla(
  yanit: YanitGovdesi, baslangic: ModAnligi, mod: KayitModu, adIcermez: boolean, ozel: SonucSozlesmesi['sunum'],
): Yanit {
  // Geç yanıt isteğin başladığı revizyonu taşır; istemci eskiyi atar.
  const modRev = baslangic.rev;
  // Mod istek sırasında açıldıysa da süz (fail-closed).
  const gizle = baslangic.acik || mod.acik;
  try {
    const hazir: unknown = yanit.ok
      ? { id: yanit.id, ok: true, result: sonucSuz(yanit.result, gizle && !adIcermez, mod, ozel) ?? null, modRev }
      : { id: yanit.id, ok: false, hata: { kod: yanit.hata.kod, mesaj: metinSuz(yanit.hata.mesaj, gizle, mod) }, modRev };
    return YanitSemasi.parse(hazir);
  } catch {
    return { id: yanit.id, ok: false, hata: { ...SUZGEC_HATASI }, modRev };
  }
}

function cerceveHazirla(abonelikId: string, olay: KayitliOlay, mod: KayitModu): OlayCercevesi | null {
  const suzulen = olayCikisi(olay, mod);
  if (suzulen === null) return null;
  const dogrulama = OlayCercevesiSemasi.safeParse({ tur: 'olay', abonelikId, olay: suzulen, modRev: mod.rev });
  return dogrulama.success ? dogrulama.data : null;
}

/**
 * Olayın çıkış görünümü (abonelik çerçevesindeki olay ile aynı): kayıt modu boşaltması + sunum + redaksiyon,
 * takma kimlik ve yapısal alanlar. Süzülemezse (sözlük yok, süzgeç hatası) `null` (fail-closed). `gorev.akis` de kullanır.
 */
export function olayCikisi(olay: KayitliOlay, mod: KayitModu): KayitliOlay | null {
  try {
    const gizle = mod.acik;
    const suzulen = suz(gizle ? kayitModuGorunumu(olay) : olay, gizle, mod);
    if (suzulen === null || typeof suzulen !== 'object' || Array.isArray(suzulen)) return null;
    const sonuc: Record<string, unknown> = { ...suzulen };
    if (gizle) kimlikleriEsle(sonuc, olay, mod);
    yapisalAlanlariGeriKoy(sonuc, olay);
    const dogrulama = KayitliOlaySemasi.safeParse(sonuc);
    return dogrulama.success ? dogrulama.data : null;
  } catch {
    return null;
  }
}

/**
 * Kayıt modu görünümü: koşu olayının gövde alanları boşaltılır (tür ve durum kalır); ofis olayı
 * yalnız `KAYIT_MODU_OFIS_ALANLARI` içindeki ilkel alanlarla kurulur.
 */
export function kayitModuGorunumu(olay: KayitliOlay): KayitliOlay {
  const kaynak: Readonly<Record<string, unknown>> = olay;
  if (!kosuOlayTuruMu(olay.type)) {
    const ofis: Record<string, unknown> = {};
    for (const [alan, deger] of Object.entries(kaynak)) {
      const ilkel = typeof deger === 'string' || typeof deger === 'number' || typeof deger === 'boolean';
      if (ilkel && KAYIT_MODU_OFIS_ALANLARI.has(alan)) ofis[alan] = deger;
    }
    return ofis as KayitliOlay;
  }
  const bos = KAYIT_MODU_BOS_ALANLAR[olay.type];
  if (bos === undefined) return olay;
  const kopya: Record<string, unknown> = { ...kaynak };
  for (const [alan, deger] of Object.entries(bos)) if (alan in kopya) kopya[alan] = Array.isArray(deger) ? [] : deger;
  delete kopya['soru']; // done.soru: seçenekli soru metni (isteğe bağlı alan; boş karşılığı yok, düşer)
  delete kopya['yapilacaklar']; // bilgi.yapilacaklar: madde metinleri (isteğe bağlı alan; düşer)
  return kopya as KayitliOlay;
}

/** Süzülmüş olaydaki kimlik alanlarını ham değerden sahne takma kimliğine çevirir (sahne ile aynı eşleme). */
function kimlikleriEsle(sonuc: Record<string, unknown>, olay: KayitliOlay, mod: KayitModu): void {
  const kaynak: Readonly<Record<string, unknown>> = olay;
  let a: SahneSunumAraclari | undefined;
  for (const [alan, tur] of Object.entries(OLAY_KIMLIK_ALANLARI)) {
    const deger = kaynak[alan];
    if (!Object.hasOwn(sonuc, alan) || typeof deger !== 'string') continue;
    a ??= sunumAraclari(mod);
    sonuc[alan] = a.tamTakma(deger) ?? a.opak(tur, deger);
  }
  // Koşu olayının hesap kimliği (kusur 2): her zaman opak `hesap-N`; `calisan.liste` ve hesap yüzleriyle aynı depo.
  const hesap = kaynak['accountId'];
  if (kosuOlayTuruMu(olay.type) && typeof hesap === 'string') sonuc['accountId'] = mod.sozlukDisiAd('hesap', hesap);
}

/** Ham kaynaktan yalnız tipi uygun protokol alanlarını geri koyar; nesne/dizi asla kopyalanmaz. */
function yapisalAlanlariGeriKoy(sonuc: Record<string, unknown>, olay: KayitliOlay): void {
  const kaynak: Readonly<Record<string, unknown>> = olay;
  const koy = (alan: string, tur: 'string' | 'number', donustur: (d: string) => string = (d) => d): void => {
    const deger = kaynak[alan];
    if (tur === 'number' && typeof deger === 'number') sonuc[alan] = deger;
    else if (tur === 'string' && typeof deger === 'string') sonuc[alan] = donustur(deger);
  };
  for (const alan of TABAN_ALANLAR) koy(alan, alan === 'type' ? 'string' : 'number');
  if (!kosuOlayTuruMu(olay.type)) return;
  for (const alan of KOSU_SAYI_ALANLARI) koy(alan, 'number');
  for (const alan of KOSU_ENUM_ALANLARI) koy(alan, 'string');
  for (const alan of KOSU_KIMLIK_ALANLARI) koy(alan, 'string', (d) => redact(d));
}

function suz(deger: unknown, gizle: boolean, mod: KayitModu): unknown {
  const sunulan = gizle ? sunum(deger, { kayitModu: true, takmaAdlar: mod.takmaAdlar() }) : deger;
  return redactDerin(sunulan);
}

/** Yapı bilen sunum varsa takma ad yalnız ad alanlarına uygulanır; yoksa genel sunum(). */
function sonucSuz(deger: unknown, gizle: boolean, mod: KayitModu, ozel: SonucSozlesmesi['sunum']): unknown {
  if (!gizle || ozel === undefined) return suz(deger, gizle, mod);
  return redactDerin(ozel(deger, sunumAraclari(mod)));
}

/**
 * Kayıt modu sunum araçları: metnin tamamı bir sözlük takma adına iniyorsa o ad, değilse (eşleşme yok ya da
 * kısmi) host ömrü boyunca kararlı opak ad. Sözlük yoksa fırlatır (fail-closed). `calisan.liste` de bunu
 * kullanır ki listedeki kimlik olay ve sahnedekiyle aynı olsun (F6).
 */
export function sunumAraclari(mod: KayitModu): SahneSunumAraclari {
  const sozluk = mod.takmaAdlar();
  const ad = takmaAdUygulayici(sozluk);
  const degerler = new Set(Object.values(sozluk));
  return {
    tamTakma: (metin) => {
      const takma = ad(metin);
      return degerler.has(takma) ? takma : undefined;
    },
    opak: (tur, gercek) => mod.sozlukDisiAd(tur, gercek),
  };
}

function metinSuz(metin: string, gizle: boolean, mod: KayitModu): string {
  const sonuc = suz(metin, gizle, mod);
  return typeof sonuc === 'string' ? sonuc : '';
}
