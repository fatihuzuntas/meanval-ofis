// Netleştirme önizleme ve onaylı Showcase changeset yazımı (`intake/kaydet.ts` + `oneri/uygula.ts` deseni):
// 1. `onizle`: küme karara açık, yansıma taze ve açıkça kesit v2 olmalı (`yansima_eski`); `approval`
//    (`dis_eylem`, `db.canli`) açılır, onaylanan üye kimlikleri önizleme kaydında dondurulur.
// 2. `yaz`: onayId + hash + revizyon + approval='bekliyor' + hedef/configOzeti + üyeler eşleşmeli; önce
//    `yaziliyor` + `bekleyen_makbuz=1` kalıcı yazılır, sonra tek POST gider.
// 3. Başarı: tek SQLite işleminde bağlar `onayli` yazılır (musteriId makbuzdan), kart ve yalnız dondurulan
//    üyeler `yazildi`; ardından `musteri.esitle()`.
// 4. 409 çakışma: kart `taslak`, önizleme kapanır, hata kartta.
// 5. Ağ/5xx belirsiz: `bekleyen_makbuz=1` kalır, yalnız `makbuzAl` aynı gövde ve anahtarla dener. Aynı küme
//    için tek istek uçar; sonuç yalnız aynı `mutation_key` kaydına yazılır.
import { createHash, randomUUID } from 'node:crypto';
import {
  MusteriBagiTuruSemasi, NetlestirmeOnizlemeSemasi, type NetlestirmeKarti, type NetlestirmeKartYazimSonucu,
  type NetlestirmeKumeParams, type NetlestirmeOnayReddetParams, type NetlestirmeOnizleParams,
  type NetlestirmeOnizleSonucu, type NetlestirmeYazParams,
} from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { MusteriDepo } from '../musteri/depo.js';
import { MUSTERI_YENILEME_MS } from '../musteri/servis.js';
import type { DefterYazmaIstemcisi } from '../showcase/defterYazma.js';
import { ChangesetIstegiSemasi, govdeSigarMi, type ChangesetIstegi } from '../showcase/defterYazmaSemasi.js';
import { kumeDurumuHesapla, NetlestirmeDepo, NetlestirmeHatasi, type KartSatiri } from './depo.js';
import { kararliJson, kisaOzet } from './kanit.js';
import { changesetHazirla, OnizlemeHatasi } from './onizleme.js';

const KayitliOnizlemeSemasi = z.strictObject({
  hedef: z.string(),
  configOzeti: z.string(),
  istek: ChangesetIstegiSemasi,
  baglar: z.array(z.strictObject({ tur: MusteriBagiTuruSemasi, deger: z.string().min(1) })),
  /** Onaylanan üye anahtarları: sonuç yalnız bunlara uygulanır. */
  uyeler: z.array(z.string().min(1)).min(1),
  onizleme: NetlestirmeOnizlemeSemasi,
});
type KayitliOnizleme = z.infer<typeof KayitliOnizlemeSemasi>;

const CAKISMA_409 = new Set(['revision_conflict', 'slug_conflict', 'identifier_conflict']);

export interface NetlestirmeYazimSecenekleri {
  db: Db;
  depo: NetlestirmeDepo;
  musteriDepo: MusteriDepo;
  defter: Pick<DefterYazmaIstemcisi, 'hedef' | 'changeset'>;
  /** Hedef + disk ofis.yaml özeti doğrulayıcı (`showcaseBagiAl` dikişi). */
  configOzeti: (hedef: string | null) => string | null;
  /** Güncel kart görünümünü üretir. */
  kartGorunumu: (kume: string) => NetlestirmeKarti;
  /** Başarılı Showcase yazımından sonra yansıma eşitlemesi. */
  esitle: () => void;
  /** `netlestirme.guncellendi` olayı yayar. */
  olay: () => void;
  saat?: () => number;
}

export class NetlestirmeYazici {
  readonly #s: NetlestirmeYazimSecenekleri;
  readonly #saat: () => number;
  /** Küme başına uçuştaki tek gönderim (eşzamanlı makbuz istekleri aynı sonucu paylaşır). */
  readonly #ucusta = new Map<string, Promise<NetlestirmeKartYazimSonucu>>();

  constructor(s: NetlestirmeYazimSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
  }

  onizle(p: NetlestirmeOnizleParams): NetlestirmeOnizleSonucu {
    const kart = this.#kartAl(p.kume);
    this.#makbuzBeklemiyor(kart);
    if (kart.durum === 'yazildi' || kart.revizyon !== p.revizyon) {
      throw new NetlestirmeHatasi('kart_bayat', 'Kart güncel değil; yenileyin');
    }
    this.#kararaAcik(p.kume);
    const hedef = this.#s.defter.hedef();
    const configOzeti = this.#s.configOzeti(hedef);
    if (hedef === null || configOzeti === null) {
      throw new NetlestirmeHatasi('crm_erisim_yok', 'Showcase yazma bağlantısı hazır değil');
    }
    const simdi = this.#saat();
    if (!this.#yansimaGuncelVeV2Mi(hedef, simdi)) {
      throw new NetlestirmeHatasi('yansima_eski', 'Müşteri yansıması eski ya da kesit v2 değil; önce eşitleyin');
    }
    const taslak = this.#s.depo.taslakCoz(kart);
    const gorunum = this.#s.kartGorunumu(p.kume);
    let hazir: ReturnType<typeof changesetHazirla>;
    try {
      hazir = changesetHazirla({
        taslak, uyeler: gorunum.uyeler,
        musteriOku: (id) => this.#s.musteriDepo.musteri(id),
        hizmetOku: (id) => this.#s.musteriDepo.hizmet(id),
        simdi,
      });
    } catch (hata) {
      if (hata instanceof OnizlemeHatasi) throw new NetlestirmeHatasi(hata.kod, hata.message);
      throw hata;
    }

    const uyeler = gorunum.uyeler.map((u) => u.anahtar);
    const kumeOzet = kisaOzet(p.kume, 16);
    const hash = createHash('sha256')
      .update(kararliJson({ kume: p.kume, revizyon: kart.revizyon, hedef, configOzeti, istek: hazir.istek, baglar: hazir.baglar, uyeler }))
      .digest('base64url');
    const mutationKey = `nl:${kumeOzet}:${hash.slice(0, 24)}`;
    const onayId = randomUUID();
    const onizleme = { onayId, hash, musteri: hazir.musteri, hizmetler: hazir.hizmetler, baglar: hazir.baglar };
    const istek: ChangesetIstegi = { mutation_key: mutationKey, ...hazir.istek };
    // Sunucu sınırı (64 KiB UTF-8) onay açılmadan denetlenir.
    if (!govdeSigarMi(istek)) throw new NetlestirmeHatasi('taslak_eksik', 'Değişiklik seti 64 KiB sınırını aşıyor');
    const kayitli: KayitliOnizleme = { hedef, configOzeti, istek, baglar: hazir.baglar, uyeler, onizleme };

    this.#s.db.tx(() => {
      if (kart.approval_id !== null) this.#onay(kart.approval_id, 'expired', simdi);
      this.#s.db.run(
        `INSERT INTO approval(id, kind, action_type, summary, input_json, status, requested_at)
          VALUES (?, 'dis_eylem', 'db.canli', ?, ?, 'bekliyor', ?)`,
        onayId, 'Showcase netleştirme yazımı',
        JSON.stringify({ kumeOzet, revizyon: kart.revizyon, hash, etkiler: ['db.canli'] }), simdi,
      );
      this.#s.db.run(
        `UPDATE netlestirme_karti SET durum = 'onay_bekliyor', approval_id = ?, mutation_key = ?,
          onizleme_hash = ?, onizleme_json = ?, hata_json = NULL, guncelleme_at = ? WHERE kume = ?`,
        onayId, mutationKey, hash, JSON.stringify(kayitli), simdi, p.kume,
      );
    });
    this.#s.olay();
    // Önizleme yalnız `kart.onizleme` içinde döner (IPC bütçesi).
    return { onayId, hash, revizyon: kart.revizyon, kart: this.#s.kartGorunumu(p.kume) };
  }

  onayReddet(p: NetlestirmeOnayReddetParams): NetlestirmeKartYazimSonucu {
    const kart = this.#kartAl(p.kume);
    this.#makbuzBeklemiyor(kart);
    if (kart.durum !== 'onay_bekliyor' || kart.approval_id !== p.onayId) {
      throw new NetlestirmeHatasi('onizleme_bayat', 'Onay bekleyen geçerli önizleme yok');
    }
    const simdi = this.#saat();
    this.#s.db.tx(() => {
      this.#onay(p.onayId, 'ret', simdi);
      this.#s.db.run(
        `UPDATE netlestirme_karti SET durum = 'taslak', revizyon = revizyon + 1, approval_id = NULL,
          mutation_key = NULL, onizleme_hash = NULL, onizleme_json = NULL, guncelleme_at = ? WHERE kume = ?`,
        simdi, p.kume,
      );
    });
    this.#s.olay();
    return { kart: this.#s.kartGorunumu(p.kume) };
  }

  async yaz(p: NetlestirmeYazParams): Promise<NetlestirmeKartYazimSonucu> {
    const kart = this.#kartAl(p.kume);
    this.#makbuzBeklemiyor(kart);
    if (kart.durum !== 'onay_bekliyor' || kart.approval_id !== p.onayId || kart.onizleme_hash !== p.hash
      || kart.revizyon !== p.revizyon || kart.mutation_key === null) {
      throw new NetlestirmeHatasi(kart.durum === 'yazildi' ? 'kart_bayat' : 'onizleme_bayat', 'Önizlemeyi yenileyin');
    }
    const kayit = this.#kayitliOnizleme(kart);
    const simdi = this.#saat();
    if (!this.#kararaAcikMi(p.kume)) {
      this.#kapat(kart, 'taslak', simdi);
      throw new NetlestirmeHatasi('kart_bayat', 'Küme ertelenmiş ya da elenmiş; önce geri alın');
    }
    const hedef = this.#s.defter.hedef();
    if (hedef !== kayit.hedef || this.#s.configOzeti(hedef) !== kayit.configOzeti || !this.#revizyonlarEslesir(kayit.istek)
      || this.#s.depo.kumeUyeleri(p.kume).map((u) => u.anahtar).join('\n') !== kayit.uyeler.join('\n')) {
      this.#kapat(kart, 'bayat', simdi);
      throw new NetlestirmeHatasi('onizleme_bayat', 'Yansıma, üyeler ya da Showcase bağlantısı değişti; önizlemeyi yenileyin');
    }
    const mutationKey = kart.mutation_key;
    this.#s.db.tx(() => {
      const onay = this.#s.db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', p.onayId)?.status;
      if (onay !== 'bekliyor') throw new NetlestirmeHatasi('onay_gecersiz', 'Onay geçersiz');
      this.#onay(p.onayId, 'izin', simdi);
      this.#s.db.run(
        "UPDATE netlestirme_karti SET durum = 'yaziliyor', bekleyen_makbuz = 1, guncelleme_at = ? WHERE kume = ?",
        simdi, p.kume,
      );
    });
    return this.#tekUcus(p.kume, () => this.#gonder(p.kume, kayit, mutationKey, false));
  }

  /** Belirsiz yazım: aynı gövde ve mutation_key ile makbuzu ister (otomatik tekrar yok). */
  async makbuzAl(p: NetlestirmeKumeParams): Promise<NetlestirmeKartYazimSonucu> {
    const suren = this.#ucusta.get(p.kume);
    if (suren !== undefined) return suren;
    const kart = this.#kartAl(p.kume);
    if (kart.durum !== 'yaziliyor' || kart.bekleyen_makbuz !== 1 || kart.mutation_key === null) {
      throw new NetlestirmeHatasi('onizleme_bayat', 'Bekleyen makbuz yok');
    }
    const kayit = this.#kayitliOnizleme(kart);
    const hedef = this.#s.defter.hedef();
    if (hedef !== kayit.hedef || this.#s.configOzeti(hedef) !== kayit.configOzeti) {
      throw new NetlestirmeHatasi('crm_erisim_yok', 'Makbuz için ilk Showcase bağlantısı ve yapılandırması gerekli');
    }
    const mutationKey = kart.mutation_key;
    return this.#tekUcus(p.kume, () => this.#gonder(p.kume, kayit, mutationKey, true));
  }

  #tekUcus(kume: string, is: () => Promise<NetlestirmeKartYazimSonucu>): Promise<NetlestirmeKartYazimSonucu> {
    const suren = this.#ucusta.get(kume);
    if (suren !== undefined) return suren;
    const yeni = is().finally(() => { if (this.#ucusta.get(kume) === yeni) this.#ucusta.delete(kume); });
    this.#ucusta.set(kume, yeni);
    return yeni;
  }

  async #gonder(kume: string, kayit: KayitliOnizleme, mutationKey: string, makbuz: boolean): Promise<NetlestirmeKartYazimSonucu> {
    const gecerliMi = (): boolean => {
      const h = this.#s.defter.hedef();
      return h === kayit.hedef && this.#s.configOzeti(h) === kayit.configOzeti;
    };
    const govde: ChangesetIstegi = { ...kayit.istek, mutation_key: mutationKey };
    const yanit = await this.#s.defter.changeset(govde, gecerliMi);
    const simdi = this.#saat();

    if (yanit.ok) {
      const musteriId = yanit.veri.result.customer.id;
      const kanit = JSON.stringify({ kumeOzet: kisaOzet(kume, 16) });
      this.#s.db.tx(() => {
        const guncel = this.#s.db.run(
          `UPDATE netlestirme_karti SET durum = 'yazildi', bekleyen_makbuz = 0, sonuc_json = ?,
            hata_json = NULL, musteri_id = ?, guncelleme_at = ? WHERE kume = ? AND mutation_key = ?`,
          JSON.stringify(yanit.veri), musteriId, simdi, kume, mutationKey,
        );
        if (guncel.changes === 0) return;
        for (const b of kayit.baglar) {
          this.#s.db.run(
            `INSERT INTO musteri_bagi(musteri_id, tur, deger, durum, kaynak, kanit_json, olusturma_at, karar_at)
              VALUES (?, ?, ?, 'onayli', 'netlestirme', ?, ?, ?)
              ON CONFLICT(musteri_id, tur, deger) DO UPDATE SET durum = 'onayli', karar_at = excluded.karar_at`,
            musteriId, b.tur, b.deger, kanit, simdi, simdi,
          );
        }
        this.#s.db.run(
          `UPDATE netlestirme_adayi SET durum = 'yazildi', guncelleme_at = ?, karar_at = ?
            WHERE anahtar IN (SELECT value FROM json_each(?))`,
          simdi, simdi, JSON.stringify(kayit.uyeler),
        );
        this.#s.depo.yazilmisKartiTemizle(kume);
      });
      this.#s.olay();
      try {
        this.#s.esitle();
      } catch {
        // Eşitleme sonraki zamanlayıcı turunda yine çalışır.
      }
      return { kart: this.#s.kartGorunumu(kume) };
    }

    const hataKaydi = JSON.stringify({
      kod: yanit.kod,
      ...(yanit.httpDurum === undefined ? {} : { httpDurum: yanit.httpDurum }),
      ...(yanit.ayrinti === undefined ? {} : { ayrinti: yanit.ayrinti }),
    });
    const kart = this.#kartAl(kume);
    if (kart.mutation_key !== mutationKey) return { kart: this.#s.kartGorunumu(kume) };
    const kesinRet = yanit.httpDurum !== undefined && yanit.httpDurum >= 400 && yanit.httpDurum < 500
      && ![401, 403, 429].includes(yanit.httpDurum);

    // 409 revision_conflict / slug_conflict / identifier_conflict: kart taslağa döner, hata kartta.
    if (yanit.httpDurum === 409 && CAKISMA_409.has(yanit.kod)) {
      this.#kapat(kart, 'taslak', simdi, hataKaydi);
      return { kart: this.#s.kartGorunumu(kume) };
    }
    // Gönderim öncesi hedef/config değişti (hiç ağa çıkmadı).
    if (yanit.kod === 'onizleme_bayat' && !makbuz) {
      this.#kapat(kart, 'bayat', simdi);
      throw new NetlestirmeHatasi('onizleme_bayat', 'Showcase bağlantısı ya da yapılandırma değişti');
    }
    // Ağ hatası / 5xx / belirsiz sonuç: bekleyen_makbuz kalır, yalnız makbuzAl yeniden dener.
    if (yanit.belirsiz || (makbuz && !kesinRet)) {
      this.#s.db.run(
        `UPDATE netlestirme_karti SET bekleyen_makbuz = 1, hata_json = ?, guncelleme_at = ?
          WHERE kume = ? AND mutation_key = ? AND durum = 'yaziliyor'`,
        hataKaydi, simdi, kume, mutationKey,
      );
      this.#s.olay();
      return { kart: this.#s.kartGorunumu(kume) };
    }
    // Erişim yok (401/403/429 ya da anahtar yok, ilk deneme): kart taslağa döner, hata fırlatılır.
    if (yanit.erisimYok && !kesinRet) {
      this.#kapat(kart, 'taslak', simdi, hataKaydi);
      throw new NetlestirmeHatasi('crm_erisim_yok', 'Showcase yazma erişimi yok');
    }
    // Kesin 4xx ret (400, 422 vb.): kart `hata` durumuna geçer.
    this.#kapat(kart, 'hata', simdi, hataKaydi);
    return { kart: this.#s.kartGorunumu(kume) };
  }

  #yansimaGuncelVeV2Mi(hedef: string, simdi: number): boolean {
    const d = this.#s.musteriDepo.durum();
    return d.cekildi_at !== null && d.nesil > 0 && (d.kesit_surumu ?? 0) >= 2 && d.hedef === hedef
      && d.son_hata_kodu === null && simdi - d.cekildi_at <= 2 * MUSTERI_YENILEME_MS;
  }

  #revizyonlarEslesir(istek: ChangesetIstegi): boolean {
    if (istek.customer.mode === 'existing') {
      const m = this.#s.musteriDepo.musteri(istek.customer.id);
      if (m === null || m.silindi_at !== null || m.revizyon !== istek.customer.expected_revision) return false;
    }
    for (const s of istek.services) {
      if (s.op !== 'update') continue;
      const h = this.#s.musteriDepo.hizmet(s.id);
      if (h === null || h.silindi_at !== null || h.revizyon !== s.expected_revision) return false;
    }
    return true;
  }

  /** Önizlemeyi kapatır: onay düşer, kart `durum`a geçer; hata verilmezse eski hata kaydı kalır. */
  #kapat(kart: KartSatiri, durum: 'taslak' | 'bayat' | 'hata', simdi: number, hataJson: string | null = null): void {
    this.#s.db.tx(() => {
      if (kart.approval_id !== null) this.#onay(kart.approval_id, 'expired', simdi);
      this.#s.db.run(
        `UPDATE netlestirme_karti SET durum = ?, revizyon = revizyon + 1, bekleyen_makbuz = 0,
          approval_id = NULL, mutation_key = NULL, onizleme_hash = NULL, onizleme_json = NULL,
          hata_json = COALESCE(?, hata_json), guncelleme_at = ? WHERE kume = ?`,
        durum, hataJson, simdi, kart.kume,
      );
    });
    this.#s.olay();
  }

  #onay(id: string, durum: 'izin' | 'ret' | 'expired', simdi: number): void {
    this.#s.db.run(
      "UPDATE approval SET status = ?, resolved_at = ? WHERE id = ? AND status IN ('bekliyor', 'izin')",
      durum, simdi, id,
    );
  }

  #kartAl(kume: string): KartSatiri {
    const k = this.#s.depo.kartAl(kume);
    if (k === null) throw new NetlestirmeHatasi('aday_yok', 'Netleştirme kartı yok');
    return k;
  }

  #makbuzBeklemiyor(kart: KartSatiri): void {
    if (kart.bekleyen_makbuz === 1 || kart.durum === 'yaziliyor' || this.#ucusta.has(kart.kume)) {
      throw new NetlestirmeHatasi('makbuz_bekliyor', 'Belirsiz yazımın makbuzu bekleniyor');
    }
  }

  /** Küme hâlâ karara açık mı (elenen ve ertelenen kümeden dış yazım yok). */
  #kararaAcikMi(kume: string): boolean {
    return kumeDurumuHesapla(this.#s.depo.kumeUyeleri(kume)).durum === 'acik';
  }

  #kararaAcik(kume: string): void {
    if (!this.#kararaAcikMi(kume)) throw new NetlestirmeHatasi('kart_bayat', 'Küme ertelenmiş ya da elenmiş; önce geri alın');
  }

  #kayitliOnizleme(kart: KartSatiri): KayitliOnizleme {
    try {
      const d = KayitliOnizlemeSemasi.safeParse(JSON.parse(kart.onizleme_json ?? 'null'));
      if (d.success) return d.data;
    } catch {
      // Bozuk kayıt bayat sayılır.
    }
    throw new NetlestirmeHatasi('onizleme_bayat', 'Önizlemeyi yenileyin');
  }
}
