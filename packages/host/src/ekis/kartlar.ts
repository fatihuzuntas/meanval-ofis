// Eşitleme sonrası fiyat kartları: teklif sonuçları (`sonuclariIsle`), kabul edilmiş ve bağlı ödemesi olmayan ek iş
// teklifi için taksit kartı (bayrakla kapalı: `TAKSIT_KARTI_ACIK`), ayda bir emsallerden katalog güncelleme kartı. Katalog kendiliğinden değişmez: öneri
// sürümü yazılır, etkinleşmesi kartın onayıyla olur. Yalnız yerel yansıma okunur; ağ ve model çağrısı yok.
import { KatalogGuncellemeVerisiSemasi, TAKSIT_KARTI_ACIK, TeklifTaksidiVerisiSemasi } from '@ofis/contracts';
import { SiteFiyatDepo } from '../fiyat/siteDepo.js';
import type { FiyatServisi } from '../fiyat/servis.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { KartTaslagi } from '../oneri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';

interface TaksitAdayi { id: string; musteri_id: string; toplam_kurus: number; para_birimi: string; ad: string; baslik: string }

export class FiyatKartTaramasi {
  constructor(
    private readonly fiyat: FiyatServisi,
    private readonly musteri: Pick<MusteriDepo, 'db' | 'durum' | 'teklif' | 'teklifFiyatRefIle'>,
    private readonly oneri: OneriServisi,
    private readonly saat: () => number = Date.now,
    private readonly taksitKartiAcik: boolean = TAKSIT_KARTI_ACIK,
  ) {}

  /** Eşitleme dinleyicisi; yansıma v5 değilse iş yok. Değişiklik olduysa true. */
  esitlemeSonrasi(simdi = this.saat()): boolean {
    // Bayrak kapalıyken bekleyen taksit kartı yansıma güncel olmasa da kapanır.
    if (!this.fiyat.hazirMi()) return this.kapaliTaksitKapat(simdi);
    const sonuc = this.fiyat.sonuclariIsle(simdi) > 0;
    const siteSonucu = (this.musteri.durum().kesit_surumu ?? 0) >= 6 && this.#siteSonuclariIsle(simdi);
    const taksit = this.taksitTara(simdi);
    const katalog = this.katalogTara(simdi);
    return sonuc || siteSonucu || taksit || katalog;
  }

  /**
   * Site kararları: makbuzu kayıp ilk yazımın teklifi `pricing_ref` ile bağlanır. Showcase'teki teklif kaynaktır:
   * onaylanan bedel ona hizalanır, müşterisiz karar teklifin müşterisine bağlanır, hâlâ açık kart kapanır (teklif
   * zaten yazılmış; yeniden onay kalıcı 409 alırdı). Kabul yalnız aynı koşulda, ret her durumda yazılır (ek iş kuralı).
   */
  #siteSonuclariIsle(simdi: number): boolean {
    const depo = new SiteFiyatDepo(this.musteri.db);
    let kartKapandi = false;
    const degisti = depo.db.tx(() => {
      let d = false;
      for (const k of depo.liste()) {
        if (k.durum !== 'onaylandi' && k.durum !== 'teklif_yazildi') continue;
        const t = k.teklifId === null ? this.musteri.teklifFiyatRefIle(k.ref) : this.musteri.teklif(k.teklifId);
        if (t === null || t.silindi_at !== null || t.tur !== 'ana' || (k.musteriId !== null && t.musteri_id !== k.musteriId)) continue;
        let kosul = k;
        if (k.teklifId === null) {
          if (!depo.teklifBagla(k.ref, { teklifId: t.id, musteriId: t.musteri_id, ...(t.toplam_kurus === null ? {} : { tutar: t.toplam_kurus }) })) continue;
          d = true;
          kosul = depo.al(k.ref) ?? k;
          const s = k.oneriId === null ? null : this.oneri.satir(k.oneriId);
          if (s !== null && (s.durum === 'acik' || s.durum === 'onay_bekliyor')) {
            this.oneri.depo.gecersizYap(s, simdi);
            kartKapandi = true;
          }
        }
        if (t.durum !== 'kabul' && t.durum !== 'red') continue;
        const ayniKosul = t.toplam_kurus === kosul.onaylananKurus && t.para_birimi === kosul.paraBirimi
          && (t.fiyat_ref === null || t.fiyat_ref === kosul.ref);
        d = depo.sonucYaz(k.ref, ayniKosul || t.durum === 'red' ? t.durum : null, simdi) || d;
      }
      return d;
    });
    if (kartKapandi) this.oneri.olay();
    return degisti;
  }

  taksitTara(simdi = this.saat()): boolean {
    if (!this.taksitKartiAcik) return this.#taksitKapat(simdi);
    // Arşivdeki müşteriye taksit yazılmaz (Showcase `customer_archived` verir).
    const adaylar = this.musteri.db.all<TaksitAdayi>(`SELECT t.id, t.musteri_id, t.toplam_kurus, t.para_birimi, m.ad, t.baslik FROM teklif_yansima t
      JOIN musteri_yansima m ON m.id = t.musteri_id AND m.silindi_at IS NULL AND m.arsiv_at IS NULL
      WHERE t.silindi_at IS NULL AND t.tur = 'ek_is' AND t.durum = 'kabul' AND t.toplam_kurus > 0
        AND NOT EXISTS (SELECT 1 FROM odeme_yansima o WHERE o.teklif_id = t.id AND o.silindi_at IS NULL) ORDER BY t.id`);
    const kartlar: KartTaslagi[] = adaylar.flatMap((t) => {
      const veri = TeklifTaksidiVerisiSemasi.safeParse({
        tur: 'teklif_taksidi', eylem: 'showcase_taksit', teklifId: t.id, toplamKurus: t.toplam_kurus, paraBirimi: t.para_birimi,
      });
      return veri.success ? [{
        // Kartta müşteri ve teklif başlığı görünür (onaylayan kimin teklifine taksit yazdığını bilir).
        dedupeKey: `taksit:${t.id}`, musteriId: t.musteri_id, hizmetId: null, varlik: `${t.ad} · ${t.baslik}`.slice(0, 300),
        veri: veri.data,
        kanitOzeti: 'Ek iş teklifi kabul edildi; taksit planı girilmedi',
      }] : [];
    });
    const gecerli = new Map(kartlar.map((k) => [k.dedupeKey, k]));
    let degisti = false;
    this.musteri.db.tx(() => {
      for (const s of this.oneri.depo.bekleyenler('teklif_taksidi')) {
        // Bedeli, para birimi ya da müşterisi değişen kart da kapanır; aşağıdaki `ekle` onu yeni veriyle açar.
        const k = gecerli.get(s.dedupe_key);
        if (k !== undefined && s.musteri_id === k.musteriId && s.varlik === k.varlik && s.veri_json === JSON.stringify(k.veri)) continue;
        this.oneri.depo.gecersizYap(s, simdi);
        degisti = true;
      }
      for (const k of kartlar) degisti = this.oneri.depo.ekle(k, simdi) || degisti;
    });
    if (degisti) this.oneri.olay();
    return degisti;
  }

  /** Başlangıçta ve bayat yansımada: bayrak kapalıysa bekleyen taksit kartları yerelde kapanır. */
  kapaliTaksitKapat(simdi = this.saat()): boolean {
    return this.taksitKartiAcik ? false : this.#taksitKapat(simdi);
  }

  /** Bayrak kapalı: yeni kart açılmaz, karar bekleyen taksit kartları kapanır. */
  #taksitKapat(simdi: number): boolean {
    const bekleyen = this.oneri.depo.bekleyenler('teklif_taksidi');
    if (bekleyen.length === 0) return false;
    this.musteri.db.tx(() => { for (const s of bekleyen) this.oneri.depo.gecersizYap(s, simdi); });
    this.oneri.olay();
    return true;
  }

  /** Ayda bir: emsal önerisi varsa öneri sürümü ve `katalog_guncelleme` kartı. Bekleyen kalibrasyon önerisi ezilmez. */
  katalogTara(simdi = this.saat()): boolean {
    if (this.fiyat.depo.oneri()?.kaynak === 'kalibrasyon') return false;
    const t = this.fiyat.aylikTik(simdi);
    if (t === null) return false;
    const dedupeKey = `katalog:${t.etkinSurum}:${t.ay}`;
    if (this.oneri.depo.anahtarlar(dedupeKey).has(dedupeKey)) {
      this.fiyat.depo.taramaYaz(t.ay, simdi);
      return false;
    }
    // Ay izi kartla aynı işlemde kesinleşir: arada kapanan süreç ayı tamamlanmış saymaz.
    const yazilan = this.fiyat.depo.db.tx(() => {
      this.fiyat.depo.taramaYaz(t.ay, simdi);
      for (const s of this.oneri.depo.bekleyenler('katalog_guncelleme')) this.oneri.depo.gecersizYap(s, simdi);
      const kayit = this.fiyat.depo.oneriYaz({
        katalog: t.katalog, kaynak: 'kalibrasyon_onerisi', dayanak: { ay: t.ay, hucreler: t.hucreler }, approvalId: null, simdi,
      });
      const veri = KatalogGuncellemeVerisiSemasi.parse({
        tur: 'katalog_guncelleme', eylem: 'katalog_onayi', surum: kayit.surum, ay: t.ay, hucreler: t.hucreler,
      });
      return this.oneri.depo.ekle({
        dedupeKey, musteriId: null, hizmetId: null, varlik: null, veri,
        kanitOzeti: `Kabul edilen ek işlerden ${t.hucreler.length} hücre için birim önerisi`,
      }, simdi);
    });
    if (yazilan) this.oneri.olay();
    return yazilan;
  }
}
