// Onay kutusu uygulaması (`intake/kaydet.ts` onay deseni): dış yazımlı kart önce önizlenir ve `approval`
// (`dis_eylem`, `db.canli`) açar; uygulamada onay ve hash eşleşmeli. `uygulaniyor` kalıcı yazılır, sonra tek
// POST gider. 409 revizyon → `onizleme_bayat` (kart açık kalır); ağ hatası/5xx → `bekleyen_makbuz`, aynı anahtarla
// `makbuzAl`. Yerel bağ ve bilgi kartı onaysızdır. Hata kaydı yalnız kod taşır (ad, alan adı, tutar yok).
// Kart kaynak hedefe bağlıdır: yansıma aynı Showcase hedefinden olmalı, gönderimden hemen önce onaylı yapılandırma
// özeti (`showcaseBagiAl`) eşleşmeli. Aynı kart için tek istek uçar; sonuç yalnız aynı `mutation_key` kaydına yazılır.
import { createHash, randomUUID } from 'node:crypto';
import type { OneriDegisiklik, OneriGirdisi, OneriKartSonucu,
  OneriKimlikParams, OneriOnizleParams, OneriOnizleme, OneriUygulaParams } from '@ofis/contracts';
import { bakimOnizle, yeniBakimIstegi } from '../bakim/onizleme.js';
import type { BakimServisi } from '../bakim/servis.js';
import type { Db } from '../db.js';
import { fiyatKartiMi } from '../ekis/onizleme.js';
import { islemMakbuzuIsle } from '../eksik/islemOnizleme.js';
import { eksikKartiMi, kayitOnizle } from '../eksik/onizleme.js';
import type { FiyatKartYazimi } from '../ekis/yazim.js';
import { faturaOnizle } from '../fatura/onizleme.js';
import type { FaturaServisi } from '../fatura/servis.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { MusteriBagiHatasi, type MusteriBagServisi } from '../musteri/bagServis.js';
import type { OneriSatiri } from './depo.js';
import type { OneriServisi } from './servis.js';
import { kesifSahiplikOnizle } from './onizleme.js';
import { topluGonder, type TopluIstek } from './topluGonder.js';
import {
  disIstekMi, faturaIstegiMi, fiyatIstegiMi, istekGonder, istekYolu, kayitIstegiMi, kayitliIstekOku, revizyonHedefleri,
  type HazirDisIstek, type HazirIstek, type OneriDefteri,
} from './istekler.js';

/** TL tahsilatlı (`settlement`) ödendi isteği yalnız bu kesit sürümünden itibaren gönderilir. */
const TAHSILAT_KESITI = 6;
const tahsilatli = (i: HazirIstek): boolean => i.tur === 'odendi' && 'settlement' in i.govde && i.govde.settlement !== undefined;

export interface OneriUygulayiciSecenekleri {
  db: Db;
  servis: OneriServisi;
  defter: OneriDefteri;
  bakim?: () => BakimServisi | null;
  fatura?: () => FaturaServisi | null;
  /** Fiyat kartları ve teklif yazımı. */
  fiyat?: () => FiyatKartYazimi | null;
  bag: Pick<MusteriBagServisi, 'ekle'>;
  /** Başarılı Showcase yazımından sonra yansıma eşitlemesi (beklenmez). */
  esitle: () => void;
  /** Yansımanın kaynak hedefi (`yansima_durumu.hedef`); başka hedefin verisi yazılmaz. */
  yansimaHedefi: () => string | null;
  /** Hedef + disk ofis.yaml özeti (`showcaseBagiAl` dikişi); bağ yoksa null. */
  configOzeti: (hedef: string | null) => string | null;
  saat?: () => number;
}

export class OneriUygulayici {
  readonly #s: OneriUygulayiciSecenekleri;
  readonly #saat: () => number;
  /** Kart başına uçuştaki tek gönderim. */
  readonly #ucusta = new Map<number, Promise<OneriKartSonucu>>();

  constructor(s: OneriUygulayiciSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
  }

  onizle(p: OneriOnizleParams): OneriOnizleme {
    const s = this.#acikSatir(p.oneriId);
    const kart = this.#s.servis.kart(s.id);
    const v = kart.veri;
    // Fiyat kartları `eylemler` taşımaz: bakım dalından önce türle ayrılır.
    if (fiyatKartiMi(v)) {
      const { istek, degisiklik } = this.#fiyat(v.tur === 'site_fiyati' ? 0 : 5).onizle(s, v, p.girdi, () => this.#bagAl());
      return this.#onayHazirla(s, istek, degisiklik, p.girdi);
    }
    if (v.tur === 'fatura_taslagi' || v.tur === 'fatura_kesim' || v.tur === 'fatura_toplu_muaf') {
      const { istek, degisiklik } = faturaOnizle(this.#fatura(), s, p.girdi, () => this.#bagAl());
      return this.#onayHazirla(s, istek, degisiklik, p.girdi);
    }
    if ('eylemler' in v) {
      const { istek, degisiklik } = bakimOnizle(this.#bakim(), s, p.girdi, () => this.#bagAl());
      return this.#onayHazirla(s, istek, degisiklik, p.girdi);
    }
    if (eksikKartiMi(v)) {
      const { istek, degisiklik } = kayitOnizle(this.#s.db, s, v, p.girdi, () => this.#bagAl(), this.#saat());
      return this.#onayHazirla(s, istek, degisiklik);
    }
    if (p.girdi !== undefined) throw new IpcHatasi('girdi_gecersiz', 'Bu kart girdi kabul etmiyor');
    if (v.eylem === 'bilgi' || v.eylem === 'yerel_bag') {
      const alanlar = v.tur === 'bag_onerisi' ? [{ alan: 'bag', onceki: null, yeni: `${v.bagTuru}:${v.deger}`.slice(0, 300) }] : [];
      return { onayId: null, hash: null, beklenenRevizyon: null, degisiklik: { eylem: v.eylem, hizmetId: s.hizmet_id, alanlar } };
    }
    const { istek, degisiklik } = kesifSahiplikOnizle(this.#s.db, s, v, () => this.#bagAl(),
      (alan) => this.#s.servis.eslesenHizmet(alan));
    return this.#onayHazirla(s, istek, degisiklik);
  }

  #bakim(): BakimServisi {
    const bakim = this.#s.bakim?.();
    if (bakim == null || !bakim.hazirMi()) throw new IpcHatasi('yansima_eski', 'Bakım için güncel Showcase v3 kesiti gerekli');
    return bakim;
  }

  #fatura(): FaturaServisi {
    const fatura = this.#s.fatura?.();
    if (fatura == null || !fatura.hazirMi()) throw new IpcHatasi('yansima_eski', 'Fatura için güncel Showcase v4 kesiti gerekli');
    return fatura;
  }

  /** Yerel site onayı için kesit gerekmez. */
  #fiyat(kesit: 0 | 5 | 6 = 5): FiyatKartYazimi {
    const fiyat = this.#s.fiyat?.();
    if (fiyat == null || (kesit !== 0 && !fiyat.hazirMi(kesit))) {
      const mesaj = kesit === 0 ? 'Fiyat servisi hazır değil' : `Fiyat kartı için güncel Showcase v${kesit} kesiti gerekli`;
      throw new IpcHatasi('yansima_eski', mesaj);
    }
    return fiyat;
  }

  /** Kayıtlı fiyat kartı isteğinin güncel durumdan yeniden kurulumu. */
  #fiyatOnizle(s: OneriSatiri, girdi?: OneriGirdisi): HazirIstek {
    const v = this.#s.servis.kart(s.id).veri;
    if (!fiyatKartiMi(v)) throw new IpcHatasi('onizleme_bayat', 'Kart değişti');
    return this.#fiyat(v.tur === 'site_fiyati' ? 0 : 5).onizle(s, v, girdi, () => this.#bagAl()).istek;
  }

  /** Bakım, fatura ya da fiyat isteği için ilgili servis hazır olmalı (değilse `yansima_eski`). */
  #servisHazir(istek: HazirIstek): void {
    // TL tahsilatlı ödendi (makbuz tekrarı dahil) v6 ister: v5 ucu `settlement`'ı şemadan reddeder, anahtar silinmesin.
    if (yeniBakimIstegi(istek) && this.#bakim().kesitSurumu() < TAHSILAT_KESITI && tahsilatli(istek)) {
      throw new IpcHatasi('yansima_eski', 'TL tahsilatı için Showcase v6 gerekli');
    }
    if (faturaIstegiMi(istek)) this.#fatura();
    if (fiyatIstegiMi(istek)) this.#fiyat(istek.tur === 'site_fiyat' ? 0 : istek.tur === 'ana_teklif' ? 6 : 5);
  }

  #bagAl(): { hedef: string; ozet: string } {
    const hedef = this.#s.defter.hedef();
    const ozet = this.#s.configOzeti(hedef);
    if (hedef === null || ozet === null) throw new IpcHatasi('crm_erisim_yok', 'Showcase bağlantısı yok');
    if (this.#s.yansimaHedefi() !== hedef) throw new IpcHatasi('onizleme_bayat', 'Yansıma başka Showcase hedefinden; önce eşitleyin');
    return { hedef, ozet };
  }

  #onayHazirla(s: OneriSatiri, istek: HazirIstek, degisiklik: OneriDegisiklik, girdi?: OneriGirdisi): OneriOnizleme {
    const dis = disIstekMi(istek);
    const hedef = disIstekMi(istek) ? istek.hedef : null;
    const yol = istekYolu(istek);
    // Toplu kartta kalem kümesi ve beklenen revizyonlar da özete girer: yeni küme yeni anahtar alır.
    const kalemler = istek.tur === 'fatura_toplu_muaf' ? { kalemler: istek.kalemler } : {};
    const hash = createHash('sha256').update(JSON.stringify({ oneriId: s.id, hedef, yol, govde: istek.govde, ...kalemler }))
      .digest('base64url');
    const onayId = randomUUID();
    const simdi = this.#saat();
    const ozet = {
      bitis: 'Showcase bitiş teyidi', sahiplik: 'Showcase sahiplik güncellemesi', fiyat: 'Bakım fiyatı',
      fatura_taslak: 'Showcase fatura taslağı', fatura_kesildi: 'Showcase fatura kesildi kaydı',
      fatura_iptal: 'Showcase fatura taslağı iptali', fatura_muaf: 'Showcase "fatura gerekmez" işareti',
      ek_is_teklifi: 'Showcase ek iş teklif taslağı', teklif_taksidi: 'Showcase teklif taksit planı', katalog: 'Fiyat kataloğu güncellemesi',
      ana_teklif: 'Showcase ana teklif taslağı',
      site_fiyat: 'Yeni site fiyatı', fatura_toplu_muaf: 'Showcase toplu "fatura gerekmez" işareti',
      kayit_changeset: 'Showcase kayıt düzeltmesi', odeme_sil: 'Showcase açık alacak silme', teklif_guncelle: 'Showcase teklif düzeltmesi',
      proje_taksit: 'Showcase proje taksit planı', proje_odendi: 'Showcase alacağı ödendi işaretleme',
    };
    this.#s.db.tx(() => {
      if (s.approval_id !== null) this.#onay(s.approval_id, 'expired');
      this.#s.db.run(`INSERT INTO approval (id, kind, action_type, summary, input_json, status, requested_at)
        VALUES (?, ?, ?, ?, ?, 'bekliyor', ?)`,
      onayId, dis ? 'dis_eylem' : 'plan', dis ? 'db.canli' : null, ozet[istek.tur as keyof typeof ozet] ?? 'Showcase bakım işlemi',
      JSON.stringify({ oneriId: s.id, hash, etkiler: dis ? ['db.canli'] : [] }), simdi);
      this.#s.db.run(`UPDATE musteri_oneri SET durum = 'onay_bekliyor', approval_id = ?, onizleme_hash = ?, mutation_key = ?,
        sonuc_json = ?, guncelleme_at = ? WHERE id = ?`,
      onayId, hash, `on:${s.id}:${hash.slice(0, 24)}`, JSON.stringify({ istek, girdi }), simdi, s.id);
    });
    this.#s.servis.olay();
    return { onayId, hash, degisiklik, beklenenRevizyon: dis ? revizyonHedefleri(istek)?.[0]?.revizyon ?? null : null };
  }

  async uygula(p: OneriUygulaParams): Promise<OneriKartSonucu> {
    const s = this.#satir(p.oneriId);
    const v = this.#s.servis.kart(s.id).veri;
    if (v.eylem === 'bilgi' || v.eylem === 'yerel_bag') {
      if (s.durum !== 'acik' && s.durum !== 'onay_bekliyor') throw new IpcHatasi('oneri_kapali', 'Öneri kapalı');
      if (v.tur === 'bag_onerisi' && s.musteri_id !== null) this.#bagEkle(s, v.bagTuru, v.deger);
      this.#kapat(s.id, 'uygulandi');
      return { kart: this.#s.servis.kart(s.id) };
    }
    if (s.bekleyen_makbuz === 1 || s.durum === 'uygulaniyor') throw new IpcHatasi('makbuz_bekliyor', 'Belirsiz yazımın makbuzu bekleniyor');
    if (s.durum !== 'onay_bekliyor' || p.onayId === undefined || p.hash === undefined
      || s.approval_id !== p.onayId || s.onizleme_hash !== p.hash || s.mutation_key === null) {
      throw new IpcHatasi(s.durum === 'acik' || s.durum === 'onay_bekliyor' ? 'onizleme_bayat' : 'oneri_kapali', 'Önizlemeyi yenileyin');
    }
    const { istek, girdi } = kayitliIstekOku(s.sonuc_json);
    const gecerliMi = (satir: OneriSatiri): boolean => {
      if (!this.#istekGecerli(satir, istek, girdi)) return false;
      return v.tur !== 'kesif_farki' || (istek.tur === 'bitis' && this.#s.servis.eslesenHizmet(v.alan)?.id === istek.hizmetId);
    };
    this.#servisHazir(istek);
    if (!gecerliMi(s)) {
      this.#bayat(s);
      throw new IpcHatasi('onizleme_bayat', 'Kayıt ya da Showcase bağlantısı değişti; önizlemeyi yenileyin');
    }
    const mutationKey = s.mutation_key;
    this.#s.db.tx(() => {
      const onay = this.#s.db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', p.onayId ?? '')?.status;
      if (onay !== 'bekliyor') throw new IpcHatasi('onay_gecersiz', 'Onay geçersiz');
      this.#onay(p.onayId ?? '', 'izin');
      if (istek.tur === 'fiyat') this.#bakim().depo.fiyatYaz(s.id, istek, this.#saat());
      else if (istek.tur === 'katalog' || istek.tur === 'site_fiyat') this.#fiyat(istek.tur === 'site_fiyat' ? 0 : 5).onayAninda(s, istek, girdi);
      else {
        if (istek.tur === 'ek_is_teklifi' || istek.tur === 'ana_teklif') this.#fiyat(istek.tur === 'ana_teklif' ? 6 : 5).onayAninda(s, istek, girdi);
        this.#s.db.run(`UPDATE musteri_oneri SET durum = 'uygulaniyor', bekleyen_makbuz = 1, guncelleme_at = ? WHERE id = ?`,
          this.#saat(), s.id);
      }
    });
    if (!disIstekMi(istek)) {
      this.#s.servis.olay();
      return { kart: this.#s.servis.kart(s.id) };
    }
    if (istek.tur === 'fatura_toplu_muaf') return this.#tekUcus(s.id, () => this.#toplu(s.id, istek, mutationKey));
    // Ana teklif onayı kartın müşteri bağını doldurmuş olabilir.
    return this.#tekUcus(s.id, () => this.#gonder(s.id, istek, mutationKey, false, () => gecerliMi(this.#satir(s.id))));
  }

  /** Toplu kart: her çağrıdan önce hedef, yapılandırma ve fatura servisi denetlenir. */
  async #toplu(id: number, istek: TopluIstek, mutationKey: string): Promise<OneriKartSonucu> {
    const gecerliMi = (): boolean => this.#hedefGecerli(istek) && this.#s.fatura?.()?.hazirMi() === true;
    const uygunMu = (odemeId: string): boolean => this.#s.fatura?.()?.topluUygun(odemeId) === true;
    const bitti = await topluGonder({ db: this.#s.db, defter: this.#s.defter, saat: this.#saat }, id, istek, mutationKey, gecerliMi, uygunMu);
    this.#s.servis.olay();
    if (bitti) this.#esitle();
    return { kart: this.#s.servis.kart(id) };
  }

  #istekGecerli(s: OneriSatiri, i: HazirIstek, girdi?: OneriGirdisi): boolean {
    const hedefler = revizyonHedefleri(i);
    if (hedefler === null || (disIstekMi(i) && !this.#hedefGecerli(i))) return false;
    for (const r of hedefler) {
      const son = this.#s.db.get<{ revizyon: number | null }>(
        `SELECT revizyon FROM ${r.tablo} WHERE id = ? AND silindi_at IS NULL`, r.id,
      );
      if (son?.revizyon !== r.revizyon) return false;
    }
    if (!yeniBakimIstegi(i) && !faturaIstegiMi(i) && !fiyatIstegiMi(i) && !kayitIstegiMi(i)) return true;
    try {
      // Önizleme güncel yansımadan yeniden üretilir; gönderilecek istek onaylananla bayt bayt aynı olmalı.
      const istek = kayitIstegiMi(i) ? kayitOnizle(this.#s.db, s, this.#s.servis.kart(s.id).veri, girdi, () => this.#bagAl(), this.#saat()).istek
        : fiyatIstegiMi(i) ? this.#fiyatOnizle(s, girdi)
        : faturaIstegiMi(i) ? faturaOnizle(this.#fatura(), s, girdi, () => this.#bagAl()).istek
          : bakimOnizle(this.#bakim(), s, girdi, () => this.#bagAl()).istek;
      return JSON.stringify(istek) === JSON.stringify(i);
    } catch {
      return false;
    }
  }

  /** Belirsiz yazım: aynı anahtar ve gövdeyle yeniden sorar (Showcase tekrarı 200 + ilk sonuç). */
  async makbuzAl(p: OneriKimlikParams): Promise<OneriKartSonucu> {
    const suren = this.#ucusta.get(p.oneriId);
    if (suren !== undefined) return suren;
    const s = this.#satir(p.oneriId);
    if (s.durum !== 'uygulaniyor' || s.bekleyen_makbuz !== 1 || s.mutation_key === null) {
      throw new IpcHatasi('oneri_kapali', 'Bekleyen makbuz yok');
    }
    const { istek } = kayitliIstekOku(s.sonuc_json);
    this.#servisHazir(istek);
    if (!disIstekMi(istek) || !this.#hedefGecerli(istek)) throw new IpcHatasi('crm_erisim_yok', 'Makbuz için ilk Showcase bağlantısı gerekli');
    const mutationKey = s.mutation_key;
    const gecerliMi = () => this.#hedefGecerli(istek)
      && (!yeniBakimIstegi(istek) || (this.#s.bakim?.()?.hazirMi() === true
        && (!tahsilatli(istek) || (this.#s.bakim?.()?.kesitSurumu() ?? 0) >= TAHSILAT_KESITI)))
      && (!faturaIstegiMi(istek) || this.#s.fatura?.()?.hazirMi() === true)
      && (!fiyatIstegiMi(istek) || this.#s.fiyat?.()?.hazirMi(istek.tur === 'ana_teklif' ? 6 : 5) === true);
    if (istek.tur === 'fatura_toplu_muaf') return this.#tekUcus(s.id, () => this.#toplu(s.id, istek, mutationKey));
    return this.#tekUcus(s.id, () => this.#gonder(s.id, istek, mutationKey, true, gecerliMi));
  }

  #tekUcus(id: number, is: () => Promise<OneriKartSonucu>): Promise<OneriKartSonucu> {
    const suren = this.#ucusta.get(id);
    if (suren !== undefined) return suren;
    const yeni = is().finally(() => { if (this.#ucusta.get(id) === yeni) this.#ucusta.delete(id); });
    this.#ucusta.set(id, yeni);
    return yeni;
  }

  /** Gönderim anında hedef ve onaylı yapılandırma özeti önizlemedekiyle aynı mı. */
  #hedefGecerli(istek: HazirDisIstek): boolean {
    const hedef = this.#s.defter.hedef();
    return hedef === istek.hedef && this.#s.configOzeti(hedef) === istek.ozet;
  }

  async #gonder(id: number, istek: HazirDisIstek, mutationKey: string, makbuz: boolean, gecerliMi: () => boolean): Promise<OneriKartSonucu> {
    const yanit = await istekGonder(this.#s.defter, istek, mutationKey, gecerliMi);
    const simdi = this.#saat();
    if (yanit.ok) {
      this.#s.db.tx(() => {
        const degisen = this.#s.db.run(`UPDATE musteri_oneri SET durum = 'uygulandi', bekleyen_makbuz = 0, sonuc_json = ?, guncelleme_at = ?,
          karar_at = ? WHERE id = ? AND mutation_key = ?`, JSON.stringify({ istek, makbuz: yanit.veri }), simdi, simdi, id, mutationKey).changes;
        if (degisen === 1) this.#s.fiyat?.()?.makbuz(istek, yanit.veri);
        if (degisen === 1) islemMakbuzuIsle(this.#s.db, istek, simdi);
      });
      this.#s.servis.olay();
      this.#esitle();
      return { kart: this.#s.servis.kart(id) };
    }
    const hata = { kod: yanit.kod, ...(yanit.httpDurum === undefined ? {} : { httpDurum: yanit.httpDurum }) };
    const s = this.#satir(id);
    if (s.mutation_key !== mutationKey) return { kart: this.#s.servis.kart(id) };
    const kesinRet = yanit.httpDurum !== undefined && yanit.httpDurum >= 400 && yanit.httpDurum < 500 && ![401, 403, 429].includes(yanit.httpDurum);
    // Revizyon çakışması kesin: ilk yazım hiç uygulanmadı (uygulansaydı tekrar 200 + ilk sonuç dönerdi).
    if (yanit.kod === 'revision_conflict' || (yanit.kod === 'onizleme_bayat' && !makbuz)) {
      this.#bayat(s);
      // Sunucu daha yeni revizyon gördü: yeniden önizleme taze yansımayla kurulsun.
      if (yanit.kod === 'revision_conflict') this.#esitle();
      throw new IpcHatasi('onizleme_bayat', 'Kayıt değişti; önizlemeyi yenileyin');
    }
    if (yanit.belirsiz || (makbuz && !kesinRet)) {
      this.#s.db.run(`UPDATE musteri_oneri SET bekleyen_makbuz = 1, sonuc_json = ?, guncelleme_at = ?
        WHERE id = ? AND mutation_key = ? AND durum = 'uygulaniyor'`, JSON.stringify({ istek, hata }), simdi, id, mutationKey);
      return { kart: this.#s.servis.kart(id) };
    }
    if (yanit.httpDurum === 429) {
      this.#bayat(s, 'crm_hiz_siniri');
      throw new IpcHatasi('crm_hiz_siniri', 'Showcase hız sınırı; biraz sonra yeniden deneyin');
    }
    if (yanit.erisimYok && !kesinRet) {
      this.#bayat(s);
      throw new IpcHatasi('crm_erisim_yok', 'Showcase yazma erişimi yok');
    }
    if (yeniBakimIstegi(istek) || faturaIstegiMi(istek) || fiyatIstegiMi(istek) || kayitIstegiMi(istek)) {
      this.#bayat(s, hata.kod);
      // Kesin ret yansımanın bayat olduğunu gösterebilir (ör. dönem alacağı zaten var, numara çakıştı); yeniden önizleme taze veriyle.
      this.#esitle();
      return { kart: this.#s.servis.kart(id) };
    }
    this.#s.db.run(`UPDATE musteri_oneri SET durum = 'hata', bekleyen_makbuz = 0, sonuc_json = ?, guncelleme_at = ?, karar_at = ?
      WHERE id = ?`, JSON.stringify({ istek, hata }), simdi, simdi, id);
    this.#s.servis.olay();
    return { kart: this.#s.servis.kart(id) };
  }

  #esitle(): void {
    try {
      this.#s.esitle();
    } catch {
      // Eşitleme sonraki zamanlayıcı turunda yine olur.
    }
  }

  #bagEkle(s: OneriSatiri, tur: Parameters<MusteriBagServisi['ekle']>[0]['tur'], deger: string): void {
    try {
      this.#s.bag.ekle({ musteriId: s.musteri_id ?? '', tur, deger }, { kaynak: 'oneri', durum: 'onayli', kanit: { oneriId: s.id } });
    } catch (hata) {
      if (hata instanceof MusteriBagiHatasi && hata.kod === 'bag_var') return;
      if (hata instanceof MusteriBagiHatasi) throw new IpcHatasi('gecersiz_bag', hata.message);
      throw hata;
    }
  }

  /** Önizleme bayatladı: onay düşer, kart açık kalır (yeniden önizlenebilir). */
  #bayat(s: OneriSatiri, kod = 'onizleme_bayat'): void {
    this.#s.db.tx(() => {
      if (s.approval_id !== null) this.#onay(s.approval_id, 'expired');
      this.#s.db.run(`UPDATE musteri_oneri SET durum = 'acik', approval_id = NULL, onizleme_hash = NULL, mutation_key = NULL,
        bekleyen_makbuz = 0, sonuc_json = ?, guncelleme_at = ? WHERE id = ?`,
      JSON.stringify({ hata: { kod } }), this.#saat(), s.id);
    });
    this.#s.servis.olay();
  }

  #kapat(id: number, durum: 'uygulandi'): void {
    const simdi = this.#saat();
    this.#s.db.run('UPDATE musteri_oneri SET durum = ?, guncelleme_at = ?, karar_at = ? WHERE id = ?', durum, simdi, simdi, id);
    this.#s.servis.olay();
  }

  #onay(id: string, durum: 'izin' | 'expired'): void {
    this.#s.db.run("UPDATE approval SET status = ?, resolved_at = ? WHERE id = ? AND status IN ('bekliyor', 'izin')",
      durum, this.#saat(), id);
  }

  #satir(id: number): OneriSatiri {
    const s = this.#s.servis.satir(id);
    if (s === null) throw new IpcHatasi('oneri_yok', 'Öneri yok');
    return s;
  }

  #acikSatir(id: number): OneriSatiri {
    const s = this.#satir(id);
    if (s.durum === 'uygulaniyor') throw new IpcHatasi('makbuz_bekliyor', 'Belirsiz yazımın makbuzu bekleniyor');
    if (s.durum !== 'acik' && s.durum !== 'onay_bekliyor') throw new IpcHatasi('oneri_kapali', 'Öneri kapalı');
    return s;
  }
}
