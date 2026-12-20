// ofis.yaml ayrıştırma, güvenli hata üretimi, v3 eşleme önerisi ve şema doğrulama.
import { isNode, LineCounter, parseDocument, type Document } from 'yaml';
import { MUSTERI_FINANSI_KURUMU, OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { icerikOzetiHesapla } from './yazici.js';

export type DogrulamaHatasi = {
  yol: string;
  mesaj: string;
  satir?: number;
  sutun?: number;
};

export type EslemeOnerisi = {
  projeId: string;
  yol?: string;
  repoId?: string | null;
  onerilenKurum: string;
};

export type CozumlemeSonucu =
  | { durum: 'gecerli'; veri: OfisYaml; ozet: string }
  | { durum: 'esleme_bekliyor'; surum: 3; eslemeOnerileri: EslemeOnerisi[]; hatalar: DogrulamaHatasi[] }
  | { durum: 'gecersiz'; hatalar: DogrulamaHatasi[] };

function konumCikar(
  doc: Document,
  yol: ReadonlyArray<PropertyKey>,
  satirSayaci: LineCounter,
): { satir?: number; sutun?: number } {
  const guvenliYol = yol.filter((p): p is string | number => typeof p === 'string' || typeof p === 'number');
  for (let uzunluk = guvenliYol.length; uzunluk >= 0; uzunluk -= 1) {
    const altYol = guvenliYol.slice(0, uzunluk);
    const dugum = altYol.length === 0 ? doc.contents : doc.getIn(altYol, true);
    if (isNode(dugum) && dugum.range) {
      const pos = satirSayaci.linePos(dugum.range[0]);
      return { satir: pos.line, sutun: pos.col };
    }
  }
  return {};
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
      const pos = satirSayaci.linePos(bas);
      return { satir: pos.line, sutun: pos.col };
    }
  }
  return {};
}

function guvenliHataMesaji(
  aciklama: string,
  dosyaYolu: string | undefined,
  konum: { satir?: number; sutun?: number },
): string {
  const dosya = dosyaYolu ? `${dosyaYolu}: ` : '';
  const konumMetni =
    konum.satir !== undefined
      ? ` (satır ${konum.satir}${konum.sutun !== undefined ? `, sütun ${konum.sutun}` : ''})`
      : '';
  return `${dosya}${aciklama}${konumMetni}`;
}

function duzNesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

function v3EslemeOnerileriUret(ham: Record<string, unknown>): EslemeOnerisi[] {
  const projeler = ham.projeler;
  if (!duzNesneMi(projeler)) return [];

  const oneriler: EslemeOnerisi[] = [];
  for (const [projeId, deger] of Object.entries(projeler)) {
    const kayit = duzNesneMi(deger) ? deger : {};
    const mevcutKurum = typeof kayit.kurum === 'string' && kayit.kurum.length > 0 ? kayit.kurum : undefined;
    // v3'te kurum tohumu yok: kayıtlı kurum ya da Meanval önerilir.
    const oneri: EslemeOnerisi = { projeId, onerilenKurum: mevcutKurum ?? MUSTERI_FINANSI_KURUMU };
    if (typeof kayit.yol === 'string') oneri.yol = kayit.yol;
    if (typeof kayit.repoId === 'string' || kayit.repoId === null) oneri.repoId = kayit.repoId;
    oneriler.push(oneri);
  }
  return oneriler;
}

/**
 * Ham ofis.yaml metnini ayrıştırır ve surum 4 şemasıyla doğrular.
 * Ayrıştırma ve toJS hatalarında kaynak satır alıntısı dışarı sızdırılmaz.
 */
export function ofisYamlCozumle(
  icerik: string,
  secenekler?: { kullanilanKurumlar?: ReadonlySet<string>; dosyaYolu?: string },
): CozumlemeSonucu {
  const satirSayaci = new LineCounter();
  const doc = parseDocument(icerik, { lineCounter: satirSayaci, uniqueKeys: true });

  if (doc.errors.length > 0) {
    const hatalar: DogrulamaHatasi[] = doc.errors.map((err) => {
      const konum = hataKonumuCikar(err, satirSayaci);
      return {
        yol: '$',
        mesaj: guvenliHataMesaji('YAML sözdizimi hatası', secenekler?.dosyaYolu, konum),
        ...konum,
      };
    });
    return { durum: 'gecersiz', hatalar };
  }

  let ham: unknown;
  try {
    ham = doc.toJS();
  } catch (hata) {
    const konum = hataKonumuCikar(hata, satirSayaci);
    return {
      durum: 'gecersiz',
      hatalar: [{ yol: '$', mesaj: guvenliHataMesaji('YAML çözümleme hatası', secenekler?.dosyaYolu, konum), ...konum }],
    };
  }

  if (!duzNesneMi(ham)) {
    return {
      durum: 'gecersiz',
      hatalar: [{ yol: '$', mesaj: 'Yapılandırma kökü bir YAML nesnesi olmalıdır', satir: 1, sutun: 1 }],
    };
  }

  if (ham.surum === 3) {
    const konum = konumCikar(doc, ['surum'], satirSayaci);
    return {
      durum: 'esleme_bekliyor',
      surum: 3,
      eslemeOnerileri: v3EslemeOnerileriUret(ham),
      hatalar: [
        {
          yol: 'surum',
          mesaj: 'ofis.yaml surum 3 tespit edildi; surum 4 için kurum eşleme onayı bekleniyor (otomatik diske yazılmaz)',
          ...konum,
        },
      ],
    };
  }

  const sonuc = OfisYamlSemasi.safeParse(ham);
  if (!sonuc.success) {
    const hatalar: DogrulamaHatasi[] = sonuc.error.issues.map((sorun) => ({
      yol: sorun.path.length > 0 ? sorun.path.join('.') : '$',
      mesaj: sorun.message,
      ...konumCikar(doc, sorun.path, satirSayaci),
    }));
    return { durum: 'gecersiz', hatalar };
  }

  // v4 §26.1: DB/kasa kayıtlarında kullanılan bir kurum YAML'dan silinemez, yalnız arşivlenebilir.
  if (secenekler?.kullanilanKurumlar && secenekler.kullanilanKurumlar.size > 0) {
    const silinenHatalar: DogrulamaHatasi[] = [];
    const kurumKonum = konumCikar(doc, ['kurumlar'], satirSayaci);
    for (const kurumId of secenekler.kullanilanKurumlar) {
      if (!Object.hasOwn(sonuc.data.kurumlar, kurumId)) {
        silinenHatalar.push({
          yol: `kurumlar.${kurumId}`,
          mesaj: `Kayıtlarda kullanılan kurum kaldırılamaz, yalnız arşivlenebilir: "${kurumId}"`,
          ...kurumKonum,
        });
      }
    }
    if (silinenHatalar.length > 0) return { durum: 'gecersiz', hatalar: silinenHatalar };
  }

  return { durum: 'gecerli', veri: sonuc.data, ozet: icerikOzetiHesapla(icerik) };
}
