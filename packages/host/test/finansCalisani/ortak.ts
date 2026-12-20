// Finans çalışanı testlerinin sahte defteri: bellek DB, yansıma tohumu, kart satırı ve uygulamada yansımayı
// değiştiren sahte Showcase. Ağ ve model yok; saat elle ilerler.
import { randomUUID } from 'node:crypto';
import type { OneriDurumu } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import { YazimKuyrugu, type HizSaati } from '../../src/finansCalisani/hiz.js';
import type { FinansKosu, FinansServisleri, KartOzeti, MusteriKapisi } from '../../src/finansCalisani/tipler.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { dbKur } from '../musteri/ortak.js';

export { dbKur };

export const M1 = '11111111-1111-4111-8111-111111111111';
export const H1 = '33333333-3333-4333-8333-333333333333';
export const AN = Date.parse('2026-11-27T09:00:00.000Z');

export interface SahteSaat extends HizSaati {
  beklemeler: number[];
  ilerle(ms: number): void;
}

export function sahteSaat(baslangic = AN): SahteSaat {
  let simdi = baslangic;
  const beklemeler: number[] = [];
  return {
    beklemeler,
    simdi: () => simdi,
    bekle: (ms) => { beklemeler.push(ms); simdi += ms; return Promise.resolve(); },
    ilerle: (ms) => { simdi += ms; },
  };
}

export function musteriEkle(db: Db, id = M1): void {
  db.run(`INSERT INTO musteri_yansima(id, ad, durum, nesil, cekildi_at, revizyon) VALUES (?, 'Ornek', 'aktif', 1, 1, 1)`, id);
  db.run(`INSERT INTO yansima_durumu(id, nesil, hedef, cekildi_at, kesit_surumu) VALUES (1, 1, 'https://showcase.test', 1, 6)
    ON CONFLICT(id) DO NOTHING`);
}

export function teklifEkle(db: Db, p: { id?: string; durum?: string; toplam?: number; tur?: string; ref?: string | null; para?: string } = {}): string {
  const id = p.id ?? randomUUID();
  db.run(`INSERT INTO teklif_yansima(id, musteri_id, baslik, durum, toplam_kurus, para_birimi, nesil, cekildi_at, tur, fiyat_ref, revizyon)
    VALUES (?, ?, 'Site', ?, ?, ?, 1, 1, ?, ?, 1)`, id, M1, p.durum ?? 'taslak', p.toplam ?? 100_000, p.para ?? 'TRY', p.tur ?? 'ana', p.ref ?? null);
  return id;
}

export function odemeEkle(db: Db, p: { teklifId?: string | null; vade: string; tutar: number; durum?: string; hizmetId?: string | null;
  donemBaslangic?: string | null; }): string {
  const id = randomUUID();
  db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, tutar_kurus, para_birimi, nesil, cekildi_at,
    teklif_id, donem_baslangic, revizyon) VALUES (?, ?, ?, 'Taksit', ?, ?, ?, 'TRY', 1, 1, ?, ?, 1)`,
  id, M1, p.hizmetId ?? null, p.durum ?? 'bekliyor', p.vade, p.tutar, p.teklifId ?? null, p.donemBaslangic ?? null);
  return id;
}

/** Ham kart satırı (sahte açıcılar için): yalnız kimlik ve durum anlamlı. */
export function kartEkle(db: Db, tur: string, durum: OneriDurumu = 'acik', musteriId: string | null = M1, veri = '{}'): number {
  const r = db.run(`INSERT INTO musteri_oneri(dedupe_key, tur, musteri_id, veri_json, kanit_ozeti, durum, bekleyen_makbuz, olusturma_at,
    guncelleme_at) VALUES (?, ?, ?, ?, 'test', ?, 0, 1, 1)`, `test:${randomUUID()}`, tur, musteriId, veri, durum);
  return Number(r.lastInsertRowid);
}

export function kosuEkle(db: Db, p: { kaynak?: 'kullanici' | 'rutin'; hassasiyet?: string; plan?: string | null; idx?: number;
  rutin?: boolean; calisan?: string; durum?: string; ui?: boolean } = {}): { runId: string; gorevId: string } {
  const gorevId = randomUUID();
  const adimId = randomUUID();
  const runId = randomUUID();
  db.run(`INSERT INTO task(id, created_at, source, prompt, target, plan_json, status, sensitivity) VALUES (?, 1, ?, 'p', 'h', ?, 'suruyor', ?)`,
    gorevId, p.kaynak ?? 'kullanici', p.plan ?? null, p.hassasiyet ?? 'ozel');
  db.run(`INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES (?, ?, ?, ?, 'p', 'calisiyor')`,
    adimId, gorevId, p.idx ?? 0, p.calisan ?? 'finansci');
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at)
    VALUES (?, ?, 1, 'claude', 'h', '/tmp', 'x', ?, 1)`, runId, adimId, p.durum ?? 'calisiyor');
  if (p.ui !== false) db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('gorev_kokeni', ?, 1, '{"kokeni":"ui"}')`, gorevId);
  if (p.rutin === true) db.run(`INSERT INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES ('r', 1, ?, 'calisti')`, gorevId);
  return { runId, gorevId };
}

/** Kartın Showcase etkisi; `hata` dönerse yazım o hatayla düşer. */
export type Etki = () => unknown;
export type Bozucu = (oneriId: number) => IpcHatasi | 'belirsiz' | null;

export interface SahteDefter {
  db: Db;
  saat: SahteSaat;
  s: FinansServisleri;
  etkiler: Map<number, Etki>;
  uygulananlar: number[];
  onizlenenler: number[];
  siteAcilis: number;
  bozucu: { f: Bozucu };
  kosu(p?: Partial<FinansKosu>): FinansKosu;
  kuyruk(): YazimKuyrugu;
}

/** Kart açar, Showcase etkisini kaydeder; etki yalnız uygulanınca yansımaya düşer. */
export function sahteDefter(): SahteDefter {
  const db = dbKur();
  const saat = sahteSaat();
  musteriEkle(db);
  db.run(`INSERT INTO fiyat_katalogu(surum, durum, kaynak, para_birimi, icerik_json, icerik_ozeti, dayanak_json, olusturma_at)
    VALUES (1, 'etkin', 'kalibrasyon', 'TRY', '{}', 'o', '{}', 1)`);
  const depo = new MusteriDepo(db);
  const etkiler = new Map<number, Etki>();
  const uygulananlar: number[] = [];
  const onizlenenler: number[] = [];
  const bozucu: { f: Bozucu } = { f: () => null };
  const d: SahteDefter = {
    db, saat, etkiler, uygulananlar, onizlenenler, siteAcilis: 0, bozucu,
    kosu: (p = {}) => ({
      runId: 'kosu-1', gorevId: 'gorev-1', dogrudan: true, yazabilir: true, yazimSayisi: 0, okunanMusteriler: new Set([M1]),
      kayitModuAcik: () => false, surer: () => true, ...p,
    }),
    kuyruk: () => new YazimKuyrugu(saat),
    s: undefined as unknown as FinansServisleri,
  };
  const esitle = () => {
    db.run('UPDATE yansima_durumu SET cekildi_at = ? WHERE id = 1', saat.simdi());
    return Promise.resolve({ durum: 'guncel' });
  };
  const musteri = {
    depo, yansimaGuncelMi: () => true, esitle, esitleTaze: esitle,
  } as unknown as MusteriKapisi;
  let anaTutar = 0;
  const kart = (tur: string, etki: Etki): number => {
    const id = kartEkle(db, tur);
    etkiler.set(id, etki);
    return id;
  };
  d.s = {
    db, musteri, saat: saat.simdi, hedefGecerli: () => true,
    oneriListe: () => ({ gizli: false, kartlar: [], acikSayilari: {} as never }),
    uygulayici: {
      onizle: (p) => {
        onizlenenler.push(p.oneriId);
        if (p.girdi?.eylem === 'showcase_ana_teklif') anaTutar = p.girdi.tutar;
        const onayId = randomUUID();
        db.run(`INSERT INTO approval (id, kind, action_type, summary, input_json, status, requested_at)
          VALUES (?, 'dis_eylem', 'db.canli', 'test', '{}', 'bekliyor', 1)`, onayId);
        return { onayId, hash: 'h'.repeat(20) };
      },
      uygula: (p) => {
        const hata = bozucu.f(p.oneriId);
        if (hata instanceof IpcHatasi) return Promise.reject(hata);
        const durum: OneriDurumu = hata === 'belirsiz' ? 'uygulaniyor' : 'uygulandi';
        db.run("UPDATE approval SET status = 'izin' WHERE id = ?", p.onayId ?? '');
        db.run('UPDATE musteri_oneri SET durum = ?, bekleyen_makbuz = ? WHERE id = ?', durum, hata === 'belirsiz' ? 1 : 0, p.oneriId);
        if (hata === null) {
          // Gerçek `onayAninda` gibi: ana teklif girdisinin tutarı site kararına yazılır.
          db.run(`UPDATE site_fiyat_karari SET durum = 'onaylandi', onaylanan_kurus = ? WHERE oneri_id = ? AND durum = 'oneri'`,
            anaTutar, p.oneriId);
          uygulananlar.push(p.oneriId);
          const makbuz = etkiler.get(p.oneriId)?.();
          if (makbuz !== undefined) db.run('UPDATE musteri_oneri SET sonuc_json = ? WHERE id = ?', JSON.stringify({ makbuz }), p.oneriId);
        }
        const k: KartOzeti = { id: p.oneriId, durum, bekleyenMakbuz: hata === 'belirsiz', hata: null };
        return Promise.resolve({ kart: k });
      },
    },
    eksikler: () => { throw new Error('kullanılmaz'); },
    kayitKartAc: () => ({ oneriId: kart('kayit_duzeltme', () => undefined) }),
    islemAc: (p) => {
      switch (p.tur) {
        case 'teklif_duzeltme': return { oneriId: kart(p.tur, () => {
          if (p.set.durum !== undefined) db.run('UPDATE teklif_yansima SET durum = ? WHERE id = ?', p.set.durum, p.teklifId);
          if (p.set.toplamKurus !== undefined) db.run('UPDATE teklif_yansima SET toplam_kurus = ? WHERE id = ?', p.set.toplamKurus, p.teklifId);
        }) };
        case 'proje_taksidi': return { oneriId: kart(p.tur, () => ({
          result: { payments: p.taksitler.map((t) => ({ key: t.anahtar, id: odemeEkle(db, { teklifId: p.teklifId, vade: t.vade, tutar: t.tutarKurus }) })) },
        })) };
        case 'odeme_odendi': return { oneriId: kart(p.tur, () => {
          db.run("UPDATE odeme_yansima SET durum = 'odendi', odeme_tarihi = ? WHERE id = ?", p.tarih, p.odemeId);
        }) };
        case 'odeme_silme': return { oneriId: kart(p.tur, () => {
          db.run('UPDATE odeme_yansima SET silindi_at = 1 WHERE id = ?', p.odemeId);
        }) };
      }
    },
    siteKartAc: (p) => {
      d.siteAcilis += 1;
      const ref = `sk-${randomUUID().replaceAll('-', '')}`;
      const id = kart('site_fiyati', () => {
        const teklifId = teklifEkle(db, { durum: 'taslak', toplam: 0, ref });
        db.run(`UPDATE teklif_yansima SET toplam_kurus = (SELECT onaylanan_kurus FROM site_fiyat_karari WHERE ref = ?) WHERE id = ?`, ref, teklifId);
        db.run("UPDATE site_fiyat_karari SET durum = 'teklif_yazildi', teklif_id = ? WHERE ref = ?", teklifId, ref);
      });
      db.run(`INSERT INTO site_fiyat_karari(ref, musteri_id, etiket, backend, katalog_surumu, girdi_json, sonuc_json, para_birimi,
        onerilen_kurus, durum, oneri_id, olusturma_at) VALUES (?, ?, ?, 'yok', 1, '{}', '{}', 'TRY', 1, 'oneri', ?, ?)`,
      ref, p.musteriId, p.etiket, id, saat.simdi());
      return { tur: 'kart', oneriId: id };
    },
    bakim: () => null,
    tarife: () => null,
    fatura: () => {
      const isaretler = new Map<string, boolean>();
      return {
        hazirMi: () => true,
        kuyruk: () => { throw new Error('kullanılmaz'); },
        kartAc: (odemeId: string) => ({ oneriId: kart('fatura_taslagi', () => {
          db.run("UPDATE odeme_yansima SET fatura_muaf_gerekce = 'muaf' WHERE id = ?", odemeId);
        }) }),
        depo: {
          gerekliIsaretler: () => isaretler,
          gerekliYaz: (id: string, g: boolean | null) => { const once = isaretler.get(id) ?? null; if (g === null) isaretler.delete(id); else isaretler.set(id, g); return once; },
          elleSil: () => undefined,
        },
      };
    },
    projeYollari: () => [],
    ilkCommit: () => Promise.resolve(null),
  };
  return d;
}
