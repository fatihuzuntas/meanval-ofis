// QR eşleme (mobil-uygulama §6): röle kodu görmez; yalnız katılımın sahiplik imzasını doğrular
// ve mühürlü kanıtı Mac'e iletir. Durumlar: acik → katildi → tamam | reddedildi | suresi_doldu.
import {
  ESLEME_SURESI_MS,
  EslemeKatilimSemasi,
  katilimImzaDogrula,
  SAAT_KAYMASI_MS,
  type EslemeKatilim,
} from '@ofis/mobil-protokol';
import type { RoleDb } from '../db.js';
import { RoleHatasi } from '../http/yanit.js';
import type { CihazDeposu } from './depo.js';

export type EslemeDurumu = 'acik' | 'katildi' | 'tamam' | 'reddedildi' | 'suresi_doldu';

type EslemeSatiri = {
  id: string;
  durum: EslemeDurumu;
  bitis: number;
  cihaz_id: string | null;
  katilim_json: string | null;
};

export type TelefonEslemeDurumu = 'bekliyor' | 'etkin' | 'reddedildi' | 'suresi_doldu';

export class EslemeServisi {
  readonly #db: RoleDb;
  readonly #cihazlar: CihazDeposu;

  constructor(db: RoleDb, cihazlar: CihazDeposu) {
    this.#db = db;
    this.#cihazlar = cihazlar;
  }

  #getir(id: string): EslemeSatiri | undefined {
    return this.#db.get<EslemeSatiri>('SELECT id, durum, bitis, cihaz_id, katilim_json FROM esleme WHERE id = ?', id);
  }

  /** Süresi geçmiş ama kapanmamış eşleme 'suresi_doldu' sayılır. */
  #gecerliDurum(s: EslemeSatiri, simdi: number): EslemeDurumu {
    if ((s.durum === 'acik' || s.durum === 'katildi') && s.bitis <= simdi) return 'suresi_doldu';
    return s.durum;
  }

  /** Mac `esleme.ac`: bitiş en çok 5 dk (+ saat kayması) ileride olabilir. */
  ac(eslemeId: string, bitis: number, simdi: number): void {
    const sinirli = Math.min(bitis, simdi + ESLEME_SURESI_MS + SAAT_KAYMASI_MS);
    if (sinirli <= simdi) throw new RoleHatasi('esleme_suresi_doldu');
    const mevcut = this.#getir(eslemeId);
    if (mevcut !== undefined) throw new RoleHatasi('esleme_kullanildi');
    this.#db.run(
      "INSERT INTO esleme (id, durum, bitis, olusturuldu) VALUES (?, 'acik', ?, ?)",
      eslemeId, sinirli, simdi,
    );
  }

  /** Telefon katılımı: imza (sahiplik) doğrulanır, cihaz `bekliyor` kaydedilir. Mac'e iletilecek katılımı döner. */
  async katil(ham: unknown, simdi: number): Promise<EslemeKatilim> {
    const sema = EslemeKatilimSemasi.safeParse(ham);
    if (!sema.success) throw new RoleHatasi('gecersiz_istek', 'katılım şeması');
    const k = sema.data;
    if (!(await katilimImzaDogrula(k))) throw new RoleHatasi('imza_gecersiz');
    return this.#db.tx(() => {
      const e = this.#getir(k.eslemeId);
      if (e === undefined) throw new RoleHatasi('esleme_yok');
      const durum = this.#gecerliDurum(e, simdi);
      if (durum === 'suresi_doldu') throw new RoleHatasi('esleme_suresi_doldu');
      if (durum !== 'acik') throw new RoleHatasi('esleme_kullanildi');
      if (this.#cihazlar.getir(k.cihazId) !== null) throw new RoleHatasi('gecersiz_istek', 'cihaz kimliği kullanımda');
      this.#cihazlar.bekliyorKaydet({ id: k.cihazId, edPub: k.telE, xPub: k.telX, eslemeId: k.eslemeId }, simdi);
      this.#db.run(
        "UPDATE esleme SET durum = 'katildi', cihaz_id = ?, katilim_json = ? WHERE id = ?",
        k.cihazId, JSON.stringify(k), k.eslemeId,
      );
      return k;
    });
  }

  /** Telefonun yokladığı durum; eşleme bu cihaza ait olmalı. */
  telefonDurumu(eslemeId: string, cihazId: string, simdi: number): TelefonEslemeDurumu {
    const e = this.#getir(eslemeId);
    if (e === undefined || e.cihaz_id !== cihazId) throw new RoleHatasi('esleme_yok');
    const durum = this.#gecerliDurum(e, simdi);
    if (durum === 'tamam') return 'etkin';
    if (durum === 'reddedildi' || durum === 'suresi_doldu') return durum;
    return 'bekliyor';
  }

  /** Mac onayı: cihaz etkinleşir, eski etkin cihaz(lar) iptal edilir; iptal edilenleri döner. */
  onayla(eslemeId: string, cihazId: string, simdi: number): string[] {
    return this.#db.tx(() => {
      const e = this.#getir(eslemeId);
      if (e === undefined || e.cihaz_id !== cihazId) throw new RoleHatasi('esleme_yok');
      const durum = this.#gecerliDurum(e, simdi);
      if (durum === 'suresi_doldu') throw new RoleHatasi('esleme_suresi_doldu');
      if (durum !== 'katildi') throw new RoleHatasi('esleme_kullanildi');
      const cihaz = this.#cihazlar.getir(cihazId);
      if (cihaz === null) throw new RoleHatasi('cihaz_yok');
      if (cihaz.durum === 'iptal') throw new RoleHatasi('cihaz_iptal');
      this.#db.run("UPDATE esleme SET durum = 'tamam', katilim_json = NULL WHERE id = ?", eslemeId);
      return this.#cihazlar.etkinlestir(cihazId, simdi);
    });
  }

  reddet(eslemeId: string, simdi: number): void {
    const e = this.#getir(eslemeId);
    if (e === undefined) throw new RoleHatasi('esleme_yok');
    const durum = this.#gecerliDurum(e, simdi);
    if (durum !== 'acik' && durum !== 'katildi') return;
    this.#db.run("UPDATE esleme SET durum = 'reddedildi', katilim_json = NULL WHERE id = ?", eslemeId);
  }

  /** Mac yeniden bağlanınca iletilecek, onay bekleyen katılımlar. */
  bekleyenKatilimlar(simdi: number): EslemeKatilim[] {
    const satirlar = this.#db.all<{ katilim_json: string }>(
      "SELECT katilim_json FROM esleme WHERE durum = 'katildi' AND bitis > ? AND katilim_json IS NOT NULL",
      simdi,
    );
    return satirlar.flatMap((s) => {
      const r = EslemeKatilimSemasi.safeParse(JSON.parse(s.katilim_json));
      return r.success ? [r.data] : [];
    });
  }

  /** Bakım: süresi dolanları kapatır, eski kayıtları siler. */
  bakim(simdi: number): void {
    this.#db.run(
      "UPDATE esleme SET durum = 'suresi_doldu', katilim_json = NULL WHERE durum IN ('acik','katildi') AND bitis <= ?",
      simdi,
    );
    this.#db.run('DELETE FROM esleme WHERE olusturuldu < ?', simdi - 7 * 86_400_000);
  }
}
