// Fiyat servisi: kalibrasyon taslağı, katalog önerisi ve onayı (approval `plan`), salt hesap, kararlar, aylık
// kalibrasyon taraması ve eşitleme sonrası müşteri sonucu. Katalog kendiliğinden değişmez: yeni sürüm yalnız
// onayla etkinleşir. Tutar, müşteri adı ya da kalem metni olay/log yüküne girmez. Model çağrısı yok.
import { randomUUID } from 'node:crypto';
import {
  FIYAT_KARAR_AZAMI, type FiyatDurumSonucu, type FiyatGirdisi, type FiyatHataKodu, type FiyatKalibrasyonDurumu,
  type FiyatKararlarParams, type FiyatKararlarSonucu, type FiyatKatalogOnaylaParams, type FiyatKatalogOneriSonucu,
  type FiyatSonucu, type KalibrasyonTaslagi, type Katalog, type KatalogGuncellemeHucresi,
} from '@ofis/contracts';
import { istanbulGunu } from '../finans/tarih.js';
import type { MusteriDepo } from '../musteri/depo.js';
import { FiyatDepo, type KatalogKaydi } from './depo.js';
import { emsalOrnekleri, type EmsalOrnegi } from './emsal.js';
import { kalibrasyonOnerisi } from './kalibrasyonOnerisi.js';
import { kalibrasyonEksikleri, katalogOner } from './katalogOner.js';
import { fiyatHesapla } from './motor.js';
import { katalogOzeti } from './ozet.js';

export class FiyatHatasi extends Error {
  constructor(readonly kod: FiyatHataKodu, mesaj: string) {
    super(mesaj);
    this.name = 'FiyatHatasi';
  }
}

/** Aylık taramanın kart taslağı; kartı açmak ve onaylamak çağıranın işidir. */
export interface AylikKalibrasyonTaslagi {
  ay: string;
  etkinSurum: number;
  hucreler: KatalogGuncellemeHucresi[];
  /** Onaylanırsa yazılacak yeni içerik (`surum` yazımda atanır). */
  katalog: Katalog;
}

export class FiyatServisi {
  readonly depo: FiyatDepo;

  constructor(
    private readonly musteri: MusteriDepo,
    private readonly yansimaGuncelMi: () => boolean,
    private readonly saat: () => number = Date.now,
  ) {
    this.depo = new FiyatDepo(musteri.db);
  }

  /** Güncel yansıma ve kesit ≥ v5 (teklif türü ve fiyat bağı v5'ten beri gelir). */
  hazirMi(): boolean {
    return this.yansimaGuncelMi() && (this.musteri.durum().kesit_surumu ?? 0) >= 5;
  }

  durum(): FiyatDurumSonucu {
    const etkin = this.depo.etkin();
    const oneri = this.depo.oneri();
    const kalibrasyon: FiyatKalibrasyonDurumu = oneri?.kaynak === 'kalibrasyon' ? 'oneri_bekliyor'
      : etkin !== null ? 'tamam' : this.depo.kalibrasyon() !== null ? 'taslak' : 'yok';
    return { gizli: false, kalibrasyon, etkinSurum: etkin?.surum ?? null, katalog: etkin?.katalog ?? null };
  }

  kalibrasyonAl(): { girdi: KalibrasyonTaslagi | null } {
    return { girdi: this.depo.kalibrasyon() };
  }

  /** Kısmi taslak kabul edilir; dönen liste öneri için eksik alanlardır. */
  kalibrasyonKaydet(girdi: KalibrasyonTaslagi): { eksikler: string[] } {
    this.depo.kalibrasyonYaz(girdi, this.saat());
    return { eksikler: kalibrasyonEksikleri(girdi) };
  }

  /** Kalibrasyondan sürüm önerisi ve bekleyen `plan` onayı. Aynı içerikle bekleyen öneri varsa o döner. */
  katalogOner(): FiyatKatalogOneriSonucu {
    const simdi = this.saat();
    return this.depo.db.tx(() => {
      const mevcut = this.depo.oneri();
      const r = katalogOner(this.depo.kalibrasyon() ?? {}, mevcut?.surum ?? this.depo.sonrakiSurum());
      if (r.tur === 'eksik') throw new FiyatHatasi('kalibrasyon_eksik', 'Kalibrasyon eksik');
      if (mevcut !== null && mevcut.kaynak === 'kalibrasyon' && mevcut.ozet === katalogOzeti(r.katalog)
        && mevcut.approvalId !== null && this.#onayDurumu(mevcut.approvalId) === 'bekliyor') {
        return { surum: mevcut.surum, hash: mevcut.ozet, onayId: mevcut.approvalId, katalog: mevcut.katalog, senaryoKontrol: r.senaryoKontrol };
      }
      if (mevcut?.approvalId) this.#onayKapat(mevcut.approvalId, 'expired', simdi);
      const onayId = randomUUID();
      this.depo.db.run(`INSERT INTO approval (id, kind, action_type, summary, input_json, status, requested_at)
        VALUES (?, 'plan', 'fiyat_katalogu', 'Fiyat kataloğu önerisi', '{}', 'bekliyor', ?)`, onayId, simdi);
      const yazilan = this.depo.oneriYaz({ katalog: r.katalog, kaynak: 'kalibrasyon', dayanak: { senaryo: r.senaryoKontrol }, approvalId: onayId, simdi });
      this.depo.db.run('UPDATE approval SET input_json = ? WHERE id = ?', JSON.stringify({ surum: yazilan.surum, hash: yazilan.ozet }), onayId);
      return { surum: yazilan.surum, hash: yazilan.ozet, onayId, katalog: yazilan.katalog, senaryoKontrol: r.senaryoKontrol };
    });
  }

  /** Bekleyen öneriyi etkinleştirir; hash ve kalibrasyon önizlemeyle aynı olmalı. */
  katalogOnayla(p: FiyatKatalogOnaylaParams): { etkinSurum: number } {
    const simdi = this.saat();
    return this.depo.db.tx(() => {
      const o = this.depo.oneri();
      if (o === null || o.surum !== p.surum) throw new FiyatHatasi('katalog_onerisi_yok', 'Bekleyen katalog önerisi yok');
      if (o.approvalId !== p.onayId || this.#onayDurumu(p.onayId) !== 'bekliyor') {
        throw new FiyatHatasi('onay_gecersiz', 'Onay geçersiz');
      }
      if (o.ozet !== p.hash || !this.#kalibrasyonlaAyni(o)) throw new FiyatHatasi('onizleme_bayat', 'Öneri değişti; yeniden önizleyin');
      this.#onayKapat(p.onayId, 'izin', simdi);
      if (!this.depo.onayla(o.surum, simdi)) throw new FiyatHatasi('katalog_onerisi_yok', 'Bekleyen katalog önerisi yok');
      return { etkinSurum: o.surum };
    });
  }

  /** Etkin katalog ve emsallerle hesap; yazmaz. */
  hesapla(girdi: FiyatGirdisi): FiyatSonucu {
    const etkin = this.depo.etkin();
    return fiyatHesapla(girdi, etkin?.katalog ?? null, etkin === null ? [] : this.emsaller(etkin.katalog));
  }

  emsaller(katalog: Katalog): EmsalOrnegi[] {
    return emsalOrnekleri(this.depo.kararlar(), katalog);
  }

  kararlar(p: FiyatKararlarParams): FiyatKararlarSonucu {
    const kararlar = this.depo.kararlar({ musteriId: p.musteriId, limit: p.limit ?? FIYAT_KARAR_AZAMI }).map((k) => ({
      ref: k.ref, musteriId: k.musteriId, olusturmaAt: k.olusturmaAt, katalogSurumu: k.katalogSurumu,
      onerilenKurus: k.onerilenKurus, onaylananKurus: k.onaylananKurus, duzeltmeEtiketi: k.duzeltmeEtiketi, durum: k.durum,
      musteriSonucu: k.musteriSonucu, teklifId: k.teklifId, dayanak: k.sonuc.dayanak, paraBirimi: k.sonuc.paraBirimi,
    }));
    return { gizli: false, kararlar };
  }

  /**
   * Ayda bir kez: emsallerden kalibrasyon önerisi taslağı. Katalog değişmez. Taslak dönerse ay izi yazılmaz;
   * çağıran izi kartla aynı işlemde `depo.taramaYaz` ile kesinleştirir (arada kapanan süreç ayı atlamasın).
   */
  aylikTik(simdi = this.saat()): AylikKalibrasyonTaslagi | null {
    const ay = istanbulGunu(simdi).slice(0, 7);
    if (this.depo.taramaIzi().son_ay === ay) return null;
    const etkin = this.depo.etkin();
    const r = etkin === null ? null : kalibrasyonOnerisi(etkin.katalog, this.emsaller(etkin.katalog));
    if (etkin === null || r === null) {
      this.depo.taramaYaz(ay, simdi);
      return null;
    }
    return { ay, etkinSurum: etkin.surum, hucreler: r.hucreler, katalog: r.katalog };
  }

  /**
   * Eşitleme sonrası: makbuzu kaybolmuş onaylı karar `pricing_ref` ile teklife bağlanır; bağlı teklifin kabul/red
   * durumu `musteri_sonucu` olur. Showcase'te bedeli, para birimi ya da fiyat bağı değişmiş teklifin kabulü Ofis
   * onayının kabulü sayılmaz: sonuç yazılmaz (varsa silinir), karar emsale girmez; onaylanan tutar korunur.
   * Döner: değişen karar sayısı.
   */
  sonuclariIsle(simdi = this.saat()): number {
    return this.depo.db.tx(() => {
      let adet = 0;
      for (const k of this.depo.kararlar()) {
        let teklifId = k.teklifId;
        if (k.durum === 'onaylandi' && teklifId === null) {
          const t = this.musteri.teklifFiyatRefIle(k.ref);
          if (t !== null && t.musteri_id === k.musteriId && this.depo.teklifYazildi(k.ref, t.id)) {
            teklifId = t.id;
            adet += 1;
          }
        }
        if (teklifId === null) continue;
        const t = this.musteri.teklif(teklifId);
        if (t === null || t.silindi_at !== null || (t.durum !== 'kabul' && t.durum !== 'red')) continue;
        const kosulDegisti = t.toplam_kurus !== k.onaylananKurus || t.para_birimi !== k.paraBirimi
          || (t.fiyat_ref !== null && t.fiyat_ref !== k.ref);
        if (t.durum === 'kabul' && kosulDegisti) {
          if (this.depo.sonucSil(k.ref)) adet += 1;
          continue;
        }
        if (this.depo.sonucYaz(k.ref, t.durum, simdi)) adet += 1;
      }
      return adet;
    });
  }

  #kalibrasyonlaAyni(o: KatalogKaydi): boolean {
    if (o.kaynak !== 'kalibrasyon') return true;
    const r = katalogOner(this.depo.kalibrasyon() ?? {}, o.surum);
    return r.tur === 'oneri' && katalogOzeti(r.katalog) === o.ozet;
  }

  #onayDurumu(id: string): string | null {
    return this.depo.db.get<{ status: string }>("SELECT status FROM approval WHERE id = ? AND kind = 'plan'", id)?.status ?? null;
  }

  #onayKapat(id: string, durum: 'izin' | 'expired', simdi: number): void {
    this.depo.db.run("UPDATE approval SET status = ?, resolved_at = ? WHERE id = ? AND status = 'bekliyor'", durum, simdi, id);
  }
}
