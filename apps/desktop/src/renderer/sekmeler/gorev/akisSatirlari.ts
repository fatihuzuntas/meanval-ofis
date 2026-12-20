// Görev canlı akışının saf üreticisi: tek görevin koşu olaylarından kronolojik satırlar (akisTurleri.ts sözleşmesi).
// Olaylar gevşek okunur (olayAlani.ts); ofis olayları satır üretmez. Kayıt modunda yalnız içeriksiz koşu satırları;
// hassas görevde (host `hassas: true` işareti) tüm olaylar host'un boşaltmasıyla aynı biçimde içeriksiz okunur.
import { GorevSorusuSemasi, type KayitliOlay } from '@ofis/contracts';
import { alanlar, metinAlani, sayiAlani } from '../../ortak/olayAlani.js';
import { AKIS_EN_DERIN, type AkisSatiri, type AracDurumu } from './akisTurleri.js';
import { LIMIT_HATA_KODLARI } from './gorevDurumu.js';

type AracSatiri = Extract<AkisSatiri, { tur: 'arac' }>;
type OnaySatiri = Extract<AkisSatiri, { tur: 'onay' }>;
type KosuSatiri = Extract<AkisSatiri, { tur: 'kosu' }>;
type Taban = Omit<KosuSatiri, 'tur' | 'olay' | 'metin'>;
type YapilacakMaddesi = Extract<AkisSatiri, { tur: 'yapilacak' }>['degisenler'][number];

export interface AkisSecenegi {
  /** Ekran kaydı modu: içerik satırı üretilmez, yalnız koşu satırları (metin '' ile). */
  kayitModu?: boolean;
  /** Görev hassas (ozel/finans): içerik alanları boş okunur. Verilmezse olaylardaki işaretten çıkarılır. */
  hassas?: boolean;
}

const MADDE_DURUMLARI: readonly string[] = ['bekliyor', 'suruyor', 'bitti'];
const NOT_TURLERI: ReadonlySet<string> = new Set(['mesaj', 'sikistirma', 'mcp', 'uzaktan']);
const LIMIT_NOTU = 'Hesap limitine takıldı; adım sıfırlanmayı bekliyor.';
/** Host `hassasOlay` ile aynı içerik alanları (kosu.ts HASSAS_BOS_ALANLAR); soru, yapılacaklar ve retler düşer. */
const ICERIK_ALANLARI: readonly string[] = ['text', 'ad', 'ozet', 'akisAdi', 'mesaj', 'metin', 'rapor'];
const DUSEN_ALANLAR: readonly string[] = ['soru', 'yapilacaklar', 'reddedilenler'];

/** Host hassas görevin koşu olayını `hassas: true` ile işaretler; biri görülünce görevin tüm akışı içeriksizdir. */
export function hassasAkisMi(olaylar: readonly KayitliOlay[]): boolean {
  return olaylar.some((o) => alanlar(o)['hassas'] === true);
}

/** Görev sonradan hassaslaştıysa `is` döneminden kalan olay da host'un hassas görünümüyle okunur. */
function icerikBosalt(o: KayitliOlay): KayitliOlay {
  const kopya: Record<string, unknown> = { ...o };
  for (const ad of ICERIK_ALANLARI) if (typeof kopya[ad] === 'string') kopya[ad] = '';
  for (const ad of DUSEN_ALANLAR) delete kopya[ad];
  return kopya as unknown as KayitliOlay;
}

/** (runId, kimlik) eşleme anahtarı; iki koşuda aynı araId ayrı satırdır. */
function anahtar(runId: string, kimlik: string): string {
  return `${runId}\u0000${kimlik}`;
}

/** Boş ya da yalnız boşluk metin undefined döner. */
function doluMetin(o: KayitliOlay, ad: string): string | undefined {
  const m = metinAlani(o, ad);
  return m !== undefined && m.trim() !== '' ? m : undefined;
}

/** TodoWrite listesini daraltır; bozuk madde düşer (en çok 50). Liste yoksa null. */
function maddeleriAyir(ham: unknown): YapilacakMaddesi[] | null {
  if (!Array.isArray(ham)) return null;
  const sonuc: YapilacakMaddesi[] = [];
  for (const x of ham.slice(0, 50) as unknown[]) {
    if (typeof x !== 'object' || x === null) continue;
    const { metin, durum } = x as Record<string, unknown>;
    if (typeof metin === 'string' && metin !== '' && typeof durum === 'string' && MADDE_DURUMLARI.includes(durum)) {
      sonuc.push({ metin, durum: durum as YapilacakMaddesi['durum'] });
    }
  }
  return sonuc;
}

function bitisDurumu(o: KayitliOlay): AracDurumu {
  const a = alanlar(o);
  if (a['reddedildi'] === true) return 'reddedildi';
  return a['ok'] === false ? 'basarisiz' : 'tamam';
}

/** Kimliğe göre tekilleştirir ve sıralar (aynı id'nin ilk örneği kalır). */
function tekilSirali(olaylar: readonly KayitliOlay[]): KayitliOlay[] {
  const gorulen = new Map<number, KayitliOlay>();
  for (const o of olaylar) if (!gorulen.has(o.id)) gorulen.set(o.id, o);
  return [...gorulen.values()].sort((a, b) => a.id - b.id);
}

class AkisUretici {
  readonly satirlar: AkisSatiri[] = [];
  /** (runId, araId) → son araç satırı; ilerleme ve bitiş buraya yazılır. */
  private readonly araclar = new Map<string, AracSatiri>();
  private readonly onaylar = new Map<string, OnaySatiri>();
  /** Araç satırı → üst kimlik (aynı koşuda); derinlik sonda hesaplanır. */
  private readonly ustler = new Map<AracSatiri, string>();
  /** (runId, üst kimlik) → önceki TodoWrite listesi; ana ajan ve alt ajan listeleri ayrı karşılaştırılır. */
  private readonly oncekiMaddeler = new Map<string, ReadonlyMap<string, YapilacakMaddesi['durum']>>();

  constructor(private readonly kayitModu: boolean) {}

  isle(o: KayitliOlay, runId: string): void {
    const taban = { id: o.id, ts: o.ts, runId, derinlik: 0 };
    if (o.type === 'started') return this.kosu(taban, 'basladi', '');
    if (o.type === 'done') return this.bitti(o, taban);
    if (o.type === 'error') return this.hata(o, taban);
    if (o.type === 'bilgi') return this.bilgi(o, taban);
    if (this.kayitModu) return;
    if (o.type === 'text' || o.type === 'reasoning') {
      const metin = doluMetin(o, 'text');
      if (metin !== undefined) this.satirlar.push({ ...taban, tur: o.type === 'text' ? 'metin' : 'dusunce', metin });
    } else if (o.type === 'tool_use') {
      this.arac(o, taban);
    } else if (o.type === 'waiting_permission') {
      const reqId = metinAlani(o, 'reqId');
      const satir: OnaySatiri = { ...taban, tur: 'onay', ozet: metinAlani(o, 'ozet') ?? '', durum: 'bekliyor' };
      this.satirlar.push(satir);
      if (reqId !== undefined) this.onaylar.set(anahtar(runId, reqId), satir);
    } else if (o.type === 'permission_resolved') {
      const reqId = metinAlani(o, 'reqId');
      const satir = reqId === undefined ? undefined : this.onaylar.get(anahtar(runId, reqId));
      if (satir === undefined) return;
      const a = alanlar(o);
      satir.durum = a['izin'] === true ? 'izin' : a['uzak'] === true ? 'uzak' : 'ret';
    }
  }

  private kosu(taban: Taban, olay: KosuSatiri['olay'], metin: string): void {
    this.satirlar.push({ ...taban, tur: 'kosu', olay, metin: this.kayitModu ? '' : metin });
  }

  private bitti(o: KayitliOlay, taban: Taban): void {
    this.kosu(taban, 'bitti', '');
    if (this.kayitModu) return;
    const soru = GorevSorusuSemasi.safeParse(alanlar(o)['soru']);
    if (soru.success) this.satirlar.push({ ...taban, tur: 'soru', soru: soru.data });
  }

  private hata(o: KayitliOlay, taban: Taban): void {
    // Limit kapanışı hata değildir (adım "Limit bekliyor" der); ham sağlayıcı mesajı gösterilmez.
    if (LIMIT_HATA_KODLARI.has(metinAlani(o, 'kod') ?? '')) {
      if (!this.kayitModu) this.satirlar.push({ ...taban, tur: 'not', seviye: 'uyari', metin: LIMIT_NOTU });
      return;
    }
    // Kayıt modu: yalnız içeriksiz koşu satırı (davranış korunur).
    if (this.kayitModu) return this.kosu(taban, 'hata', '');
    const mesaj = doluMetin(o, 'mesaj');
    if (mesaj !== undefined) {
      this.satirlar.push({ ...taban, tur: 'not', seviye: 'hata', metin: mesaj });
      return;
    }
    // Hassas görev (host mesajı boşaltır): kurtarılabilir hata koşuyu bitirmez (ör. Codex yeniden bağlanıyor),
    // içeriksiz uyarıdır; koşu sonu etiketi yalnız kurtarılamaz hata için.
    if (alanlar(o)['kurtarilabilir'] === true) this.satirlar.push({ ...taban, tur: 'not', seviye: 'uyari', metin: '' });
    else this.kosu(taban, 'hata', '');
  }

  private bilgi(o: KayitliOlay, taban: Taban): void {
    const tur = metinAlani(o, 'tur');
    if (tur === 'kesildi') return this.kosu(taban, 'kesildi', doluMetin(o, 'metin') ?? '');
    if (this.kayitModu || tur === undefined) return;
    if (NOT_TURLERI.has(tur)) {
      const metin = doluMetin(o, 'metin');
      if (metin !== undefined) this.satirlar.push({ ...taban, tur: 'not', seviye: 'bilgi', metin });
    } else if (tur === 'yapilacaklar') {
      this.yapilacaklar(o, taban);
    } else if (tur === 'ilerleme') {
      const araId = metinAlani(o, 'araId');
      const metin = doluMetin(o, 'metin');
      const satir = araId === undefined ? undefined : this.araclar.get(anahtar(taban.runId, araId));
      if (satir !== undefined && metin !== undefined) satir.ilerleme = metin;
    }
  }

  /** Önceki listeye göre yeni ya da durumu değişen maddeler; değişen yoksa satır yok. */
  private yapilacaklar(o: KayitliOlay, taban: Taban): void {
    const liste = maddeleriAyir(alanlar(o)['yapilacaklar']);
    if (liste === null) return;
    const k = anahtar(taban.runId, metinAlani(o, 'ustAraId') ?? '');
    const onceki = this.oncekiMaddeler.get(k);
    const degisenler = liste.filter((m) => onceki?.get(m.metin) !== m.durum);
    this.oncekiMaddeler.set(k, new Map(liste.map((m) => [m.metin, m.durum])));
    if (degisenler.length > 0) this.satirlar.push({ ...taban, tur: 'yapilacak', degisenler });
  }

  private arac(o: KayitliOlay, taban: Taban): void {
    const araId = metinAlani(o, 'araId') ?? null;
    const k = araId === null ? undefined : anahtar(taban.runId, araId);
    const ad = metinAlani(o, 'ad') ?? '';
    const ozet = metinAlani(o, 'ozet') ?? '';
    const akisAdi = metinAlani(o, 'akisAdi') ?? null;
    if (metinAlani(o, 'phase') === 'end') {
      const acik = k === undefined ? undefined : this.araclar.get(k);
      if (acik !== undefined && acik.durum === 'suruyor') {
        acik.durum = bitisDurumu(o);
        acik.sureMs = Math.max(0, o.ts - acik.ts);
        if (acik.ad === '') acik.ad = ad;
        if (ozet !== '') acik.ozet = ozet;
        acik.akisAdi ??= akisAdi;
        return;
      }
      this.aracSatiri(o, taban, { araId, ad, ozet, akisAdi, durum: bitisDurumu(o) }, k);
      return;
    }
    const acik = k === undefined ? undefined : this.araclar.get(k);
    if (acik !== undefined && acik.durum === 'suruyor') return; // aynı aracın ikinci başlangıcı
    this.aracSatiri(o, taban, { araId, ad, ozet, akisAdi, durum: 'suruyor' }, k);
  }

  private aracSatiri(
    o: KayitliOlay,
    taban: Taban,
    d: Pick<AracSatiri, 'araId' | 'ad' | 'ozet' | 'akisAdi' | 'durum'>,
    k: string | undefined,
  ): void {
    const satir: AracSatiri = {
      ...taban, tur: 'arac', ...d, kind: metinAlani(o, 'kind') ?? '', sureMs: null, ilerleme: null,
    };
    this.satirlar.push(satir);
    if (k !== undefined) this.araclar.set(k, satir);
    const ust = metinAlani(o, 'ustAraId');
    if (ust !== undefined) this.ustler.set(satir, ust);
  }

  /** ustAraId zinciri: üst bulunamazsa ya da döngüde 0; AKIS_EN_DERIN tavanı. */
  derinlikleriYaz(): void {
    for (const satir of this.ustler.keys()) {
      const zincir = new Set<AracSatiri>([satir]);
      let simdiki = satir;
      let derinlik = 0;
      for (;;) {
        const ustId = this.ustler.get(simdiki);
        if (ustId === undefined) break;
        const ust = this.araclar.get(anahtar(simdiki.runId, ustId));
        if (ust === undefined || zincir.has(ust)) {
          derinlik = ust === undefined ? derinlik : 0;
          break;
        }
        zincir.add(ust);
        derinlik += 1;
        simdiki = ust;
      }
      satir.derinlik = Math.min(derinlik, AKIS_EN_DERIN);
    }
  }
}

/**
 * Tek görevin (bir ya da çok koşu) olaylarından akış satırları. Girdi sırasız ve tekrarlı olabilir; `id`'ye göre
 * tekilleştirilip sıralanır. `done.soru` satırı `kosu/bitti` ile aynı `id`'yi taşır (görünüm anahtarı `tur` ile ayırır).
 */
export function akisSatirlari(olaylar: readonly KayitliOlay[], secenek: AkisSecenegi = {}): AkisSatiri[] {
  const uretici = new AkisUretici(secenek.kayitModu === true);
  const hassas = secenek.hassas === true || hassasAkisMi(olaylar);
  for (const ham of tekilSirali(olaylar)) {
    const o = hassas ? icerikBosalt(ham) : ham;
    const runId = metinAlani(o, 'runId');
    if (runId === undefined || sayiAlani(o, 'ts') === undefined) continue;
    uretici.isle(o, runId);
  }
  uretici.derinlikleriYaz();
  return uretici.satirlar;
}
