// Netleştirme SQLite deposu (göç 019 `netlestirme_adayi`, `netlestirme_karti`).
// Kurallar: `yazildi` üye hiç dönmez; `elendi` üye `kanit_ozeti === elenen_kanit_ozeti` iken korunur,
// kanıt değiştiyse `acik` + `yeniden_acildi = 1` olur. Yeni üye elenmiş kümeye katılınca yalnız yeni üye
// `acik` gelir. Taslak kaydı iyimser kilitle (`revizyon`) yapılır. Makbuz bekleyen kartın üyeleri yeniden
// hesapta kümesinde sabit kalır (sonuç dondurulan üyelere uygulanır, kart erişilebilir kalır).
import {
  NetlestirmeKartHatasiSemasi, NetlestirmeOnizlemeSemasi, NetlestirmeTaslakSemasi, NetlestirmeUyeKanitiSemasi,
  type NetlestirmeAdayDurumu, type NetlestirmeAdayTuru, type NetlestirmeElemeNedeni, type NetlestirmeHataKodu,
  type NetlestirmeKartDurumu, type NetlestirmeKartHatasi, type NetlestirmeOnizleme, type NetlestirmeSayilari,
  type NetlestirmeTaslak, type NetlestirmeUye, type NetlestirmeUyeKaniti,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import type { KumeAdayi } from './kumele.js';

export class NetlestirmeHatasi extends Error {
  constructor(readonly kod: NetlestirmeHataKodu, mesaj: string) {
    super(mesaj);
    this.name = 'NetlestirmeHatasi';
  }
}

export interface AdaySatiri {
  anahtar: string;
  tur: NetlestirmeAdayTuru;
  kume: string;
  kanit_ozeti: string;
  kanit_json: string;
  sira_puani: number;
  durum: NetlestirmeAdayDurumu;
  eleme_nedeni: NetlestirmeElemeNedeni | null;
  elenen_kanit_ozeti: string | null;
  yeniden_acildi: number;
  ilk_gorulme_at: number;
  guncelleme_at: number;
  karar_at: number | null;
}

export interface KartSatiri {
  kume: string;
  uyeler_json: string;
  taslak_json: string;
  revizyon: number;
  durum: NetlestirmeKartDurumu;
  approval_id: string | null;
  mutation_key: string | null;
  onizleme_hash: string | null;
  onizleme_json: string | null;
  bekleyen_makbuz: number;
  sonuc_json: string | null;
  hata_json: string | null;
  musteri_id: string | null;
  olusturma_at: number;
  guncelleme_at: number;
}

export interface AdayUygulamaSonucu {
  yeniAdayAdedi: number;
  yenidenAcilanAdedi: number;
}

const BOS_KANIT: NetlestirmeUyeKaniti = {
  etiket: null, repo: null, fqdnler: [], yerelYol: null, panelId: null, uygulamaUuid: null, canli: false,
  bitisGun: null, bitisKaynagi: null, bitisDogrulamaAt: null, kayitSirketi: null, aKayitlari: [],
  musteriId: null, projeId: null, kurumId: null, ortakRepo: false, worktreeMi: false,
};

/** Belirsiz yazımı süren kart: üyeleri ve önizlemesi değişmez. */
const kilitliMi = (k: KartSatiri): boolean => k.bekleyen_makbuz === 1 || k.durum === 'yaziliyor';

export function uyeCoz(s: AdaySatiri): NetlestirmeUye {
  let kanit = BOS_KANIT;
  try {
    const d = NetlestirmeUyeKanitiSemasi.safeParse(JSON.parse(s.kanit_json));
    if (d.success) kanit = d.data;
  } catch {
    // Bozuk JSON varsayılan boş kanıta düşer.
  }
  return {
    anahtar: s.anahtar, tur: s.tur, durum: s.durum, siraPuani: s.sira_puani,
    yenidenAcildi: s.yeniden_acildi === 1, elemeNedeni: s.eleme_nedeni, kanit,
  };
}

export function kumeDurumuHesapla(uyeler: readonly AdaySatiri[]): {
  durum: NetlestirmeAdayDurumu;
  yenidenAcildi: boolean;
  yeniKanit: boolean;
  elemeNedeni: NetlestirmeElemeNedeni | null;
} {
  const hepsiYazildi = uyeler.length > 0 && uyeler.every((u) => u.durum === 'yazildi');
  if (hepsiYazildi) return { durum: 'yazildi', yenidenAcildi: false, yeniKanit: false, elemeNedeni: null };
  const etkin = uyeler.filter((u) => u.durum !== 'yazildi');
  const acikVar = etkin.some((u) => u.durum === 'acik');
  const elendiVar = etkin.some((u) => u.durum === 'elendi');
  const yenidenAcildi = etkin.some((u) => u.yeniden_acildi === 1);
  if (acikVar) return { durum: 'acik', yenidenAcildi, yeniKanit: yenidenAcildi || elendiVar, elemeNedeni: null };
  if (etkin.some((u) => u.durum === 'ertelendi')) return { durum: 'ertelendi', yenidenAcildi: false, yeniKanit: false, elemeNedeni: null };
  const ilkNeden = etkin.find((u) => u.eleme_nedeni !== null)?.eleme_nedeni ?? null;
  return { durum: 'elendi', yenidenAcildi: false, yeniKanit: false, elemeNedeni: ilkNeden };
}

export class NetlestirmeDepo {
  constructor(readonly db: Db) {}

  tumAdaylar(): AdaySatiri[] {
    return this.db.all<AdaySatiri>('SELECT * FROM netlestirme_adayi ORDER BY sira_puani DESC, anahtar ASC');
  }

  kumeUyeleri(kume: string): AdaySatiri[] {
    return this.db.all<AdaySatiri>('SELECT * FROM netlestirme_adayi WHERE kume = ? ORDER BY anahtar ASC', kume);
  }

  kartAl(kume: string): KartSatiri | null {
    return this.db.get<KartSatiri>('SELECT * FROM netlestirme_karti WHERE kume = ?', kume) ?? null;
  }

  tumKartlar(): KartSatiri[] {
    return this.db.all<KartSatiri>('SELECT * FROM netlestirme_karti ORDER BY kume ASC');
  }

  /** Kuyruk ve olay için küme bazlı sayılar. */
  sayilar(): NetlestirmeSayilari & { bekleyenMakbuz: number } {
    const gruplar = new Map<string, AdaySatiri[]>();
    for (const a of this.tumAdaylar()) {
      const l = gruplar.get(a.kume) ?? [];
      l.push(a);
      gruplar.set(a.kume, l);
    }
    let acik = 0;
    let ertelenen = 0;
    let elenen = 0;
    let yazildi = 0;
    for (const uyeler of gruplar.values()) {
      const d = kumeDurumuHesapla(uyeler).durum;
      if (d === 'acik') acik += 1;
      else if (d === 'ertelendi') ertelenen += 1;
      else if (d === 'elendi') elenen += 1;
      else yazildi += 1;
    }
    const bekleyenMakbuz = this.db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM netlestirme_karti WHERE bekleyen_makbuz = 1',
    )?.n ?? 0;
    return { acik, ertelenen, elenen, yazildi, bekleyenMakbuz };
  }

  /** Yeniden hesaplanan adayları mevcut kararlarla birleştirir (eleme ve yazım korunur). */
  adaylariUygula(adaylar: readonly KumeAdayi[], simdi: number): AdayUygulamaSonucu {
    let yeniAdayAdedi = 0;
    let yenidenAcilanAdedi = 0;
    this.db.tx(() => {
      const mevcutMap = new Map(this.tumAdaylar().map((a) => [a.anahtar, a]));
      const kilitli = new Set(this.tumKartlar().filter(kilitliMi).map((k) => k.kume));
      const kumeTasinma = new Map<string, Set<string>>();
      const yeniUyeli = new Set(adaylar.filter((a) => !mevcutMap.has(a.anahtar)).map((a) => a.kume));
      for (const aday of adaylar) {
        const once = mevcutMap.get(aday.anahtar);
        // Kilitli kümenin üyesi taşınmaz; kilitli kümeye yeni üye eklenmez (kendi kümesinde bekler).
        const a = once !== undefined && kilitli.has(once.kume) ? { ...aday, kume: once.kume }
          : kilitli.has(aday.kume) ? { ...aday, kume: once?.kume ?? aday.anahtar } : aday;
        const kanitJson = JSON.stringify(a.kanit);
        if (once === undefined) {
          this.db.run(
            `INSERT INTO netlestirme_adayi(anahtar, tur, kume, kanit_ozeti, kanit_json, sira_puani, durum,
              eleme_nedeni, elenen_kanit_ozeti, yeniden_acildi, ilk_gorulme_at, guncelleme_at, karar_at)
              VALUES (?, ?, ?, ?, ?, ?, 'acik', NULL, NULL, 0, ?, ?, NULL)`,
            a.anahtar, a.tur, a.kume, a.kanitOzeti, kanitJson, a.siraPuani, simdi, simdi,
          );
          yeniAdayAdedi += 1;
          continue;
        }
        if (once.kume !== a.kume) {
          const s = kumeTasinma.get(once.kume) ?? new Set<string>();
          s.add(a.kume);
          kumeTasinma.set(once.kume, s);
        }
        if (once.durum === 'yazildi') {
          this.db.run(
            'UPDATE netlestirme_adayi SET kume = ?, kanit_json = ?, sira_puani = ?, guncelleme_at = ? WHERE anahtar = ?',
            a.kume, kanitJson, a.siraPuani, simdi, a.anahtar,
          );
          continue;
        }
        if (once.durum === 'elendi') {
          // Kümeye yeni üye katıldıysa eski üye açılmaz; elenmiş kanıt yeni özete taşınır.
          if (once.elenen_kanit_ozeti === a.kanitOzeti || yeniUyeli.has(a.kume)) {
            this.db.run(`UPDATE netlestirme_adayi SET kume = ?, kanit_ozeti = ?, elenen_kanit_ozeti = ?, kanit_json = ?,
              sira_puani = ?, guncelleme_at = ? WHERE anahtar = ?`, a.kume, a.kanitOzeti, a.kanitOzeti, kanitJson, a.siraPuani, simdi, a.anahtar);
          } else {
            this.db.run(
              `UPDATE netlestirme_adayi SET kume = ?, kanit_ozeti = ?, kanit_json = ?, sira_puani = ?,
                durum = 'acik', eleme_nedeni = NULL, yeniden_acildi = 1, guncelleme_at = ?, karar_at = NULL
                WHERE anahtar = ?`,
              a.kume, a.kanitOzeti, kanitJson, a.siraPuani, simdi, a.anahtar,
            );
            yenidenAcilanAdedi += 1;
          }
          continue;
        }
        this.db.run(
          'UPDATE netlestirme_adayi SET kume = ?, kanit_ozeti = ?, kanit_json = ?, sira_puani = ?, guncelleme_at = ? WHERE anahtar = ?',
          a.kume, a.kanitOzeti, kanitJson, a.siraPuani, simdi, a.anahtar,
        );
      }

      // Küme anahtarı küçülerek değiştiyse (yeni üye katılımı), boşalan eski kartı yeni kümeye taşı.
      for (const [eskiKume, hedefler] of kumeTasinma) {
        if (hedefler.size !== 1) continue;
        const [yeniKume] = hedefler;
        if (yeniKume === undefined || this.kumeUyeleri(eskiKume).length > 0) continue;
        const eskiKart = this.kartAl(eskiKume);
        if (eskiKart === null || eskiKart.bekleyen_makbuz === 1 || eskiKart.durum === 'yaziliyor' || eskiKart.durum === 'yazildi') continue;
        if (this.kartAl(yeniKume) !== null) continue;
        const yeniUyeler = this.kumeUyeleri(yeniKume).map((u) => u.anahtar);
        const durum = eskiKart.durum === 'onay_bekliyor' ? 'bayat' : eskiKart.durum;
        if (eskiKart.durum === 'onay_bekliyor' && eskiKart.approval_id !== null) {
          this.db.run("UPDATE approval SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'bekliyor'", simdi, eskiKart.approval_id);
        }
        this.db.run(
          `UPDATE netlestirme_karti SET kume = ?, uyeler_json = ?, durum = ?,
            approval_id = CASE WHEN ? = 'bayat' THEN NULL ELSE approval_id END,
            onizleme_hash = CASE WHEN ? = 'bayat' THEN NULL ELSE onizleme_hash END,
            onizleme_json = CASE WHEN ? = 'bayat' THEN NULL ELSE onizleme_json END,
            mutation_key = CASE WHEN ? = 'bayat' THEN NULL ELSE mutation_key END,
            guncelleme_at = ? WHERE kume = ?`,
          yeniKume, JSON.stringify(yeniUyeler), durum, durum, durum, durum, durum, simdi, eskiKume,
        );
      }

      // Mevcut açık kartların üye listesini güncel tut; onay bekleyen kartta üyeler değiştiyse bayatla.
      for (const kart of this.tumKartlar()) {
        if (kart.durum === 'yazildi') this.yazilmisKartiTemizle(kart.kume);
        if (kilitliMi(kart) || kart.durum === 'yazildi') continue;
        const uyeler = this.kumeUyeleri(kart.kume).map((u) => u.anahtar);
        if (uyeler.length === 0) continue;
        const yeniJson = JSON.stringify(uyeler);
        if (yeniJson === kart.uyeler_json) continue;
        if (kart.durum === 'onay_bekliyor') {
          if (kart.approval_id !== null) {
            this.db.run("UPDATE approval SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'bekliyor'", simdi, kart.approval_id);
          }
          this.db.run(
            `UPDATE netlestirme_karti SET uyeler_json = ?, durum = 'bayat', approval_id = NULL,
              onizleme_hash = NULL, onizleme_json = NULL, mutation_key = NULL, guncelleme_at = ? WHERE kume = ?`,
            yeniJson, simdi, kart.kume,
          );
        } else {
          this.db.run('UPDATE netlestirme_karti SET uyeler_json = ?, guncelleme_at = ? WHERE kume = ?', yeniJson, simdi, kart.kume);
        }
      }
    });
    return { yeniAdayAdedi, yenidenAcilanAdedi };
  }

  /** Yazılmış kümeye yazılmamış üye katıldıysa eski kart silinir; sonraki görünüm yeni taslak açar. */
  yazilmisKartiTemizle(kume: string): void {
    if (this.kumeUyeleri(kume).some((u) => u.durum !== 'yazildi')) {
      this.db.run("DELETE FROM netlestirme_karti WHERE kume = ? AND durum = 'yazildi'", kume);
    }
  }

  /** Kart yoksa varsayılan taslakla oluşturur; varsa mevcut satırı döndürür. */
  kartHazirla(kume: string, uyeler: readonly string[], taslak: NetlestirmeTaslak, simdi: number): KartSatiri {
    const mevcut = this.kartAl(kume);
    if (mevcut !== null) return mevcut;
    this.db.run(
      `INSERT INTO netlestirme_karti(kume, uyeler_json, taslak_json, revizyon, durum, olusturma_at, guncelleme_at)
        VALUES (?, ?, ?, 1, 'taslak', ?, ?)`,
      kume, JSON.stringify([...uyeler]), JSON.stringify(taslak), simdi, simdi,
    );
    const kayit = this.kartAl(kume);
    if (kayit === null) throw new NetlestirmeHatasi('aday_yok', 'Netleştirme kartı oluşturulamadı');
    return kayit;
  }

  taslakKaydet(kume: string, revizyon: number, taslak: NetlestirmeTaslak, simdi: number): KartSatiri {
    return this.db.tx(() => {
      const k = this.kartAl(kume);
      if (k === null) throw new NetlestirmeHatasi('aday_yok', 'Netleştirme kartı yok');
      if (k.bekleyen_makbuz === 1 || k.durum === 'yaziliyor') {
        throw new NetlestirmeHatasi('makbuz_bekliyor', 'Belirsiz yazımın makbuzu bekleniyor');
      }
      if (k.durum === 'yazildi' || k.revizyon !== revizyon) {
        throw new NetlestirmeHatasi('kart_bayat', 'Kart güncel değil; yenileyin');
      }
      if (k.approval_id !== null) {
        this.db.run("UPDATE approval SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'bekliyor'", simdi, k.approval_id);
      }
      this.db.run(
        `UPDATE netlestirme_karti SET taslak_json = ?, revizyon = revizyon + 1, durum = 'taslak',
          approval_id = NULL, mutation_key = NULL, onizleme_hash = NULL, onizleme_json = NULL,
          hata_json = NULL, guncelleme_at = ? WHERE kume = ?`,
        JSON.stringify(taslak), simdi, kume,
      );
      const yeni = this.kartAl(kume);
      if (yeni === null) throw new NetlestirmeHatasi('aday_yok', 'Netleştirme kartı yok');
      return yeni;
    });
  }

  ertele(kume: string, simdi: number): void {
    const uyeler = this.kumeUyeleri(kume);
    if (uyeler.length === 0) throw new NetlestirmeHatasi('aday_yok', 'Aday küme yok');
    const kart = this.kartAl(kume);
    if (kart !== null && kilitliMi(kart)) {
      throw new NetlestirmeHatasi('makbuz_bekliyor', 'Belirsiz yazımın makbuzu bekleniyor');
    }
    this.db.tx(() => {
      this.db.run(
        `UPDATE netlestirme_adayi SET durum = 'ertelendi', guncelleme_at = ?, karar_at = ?
          WHERE kume = ? AND durum IN ('acik', 'ertelendi')`,
        simdi, simdi, kume,
      );
      if (kart !== null) this.#onayiKapat(kart, simdi);
    });
  }

  topluEle(kumeler: readonly string[], neden: NetlestirmeElemeNedeni, simdi: number): { elenenKumeler: string[]; elenenAdayAdedi: number } {
    const elenenKumeler: string[] = [];
    let elenenAdayAdedi = 0;
    this.db.tx(() => {
      for (const kume of new Set(kumeler)) {
        const kart = this.kartAl(kume);
        if (kart !== null && kilitliMi(kart)) {
          throw new NetlestirmeHatasi('makbuz_bekliyor', 'Belirsiz yazımı olan küme elenemez');
        }
        const sonuc = this.db.run(
          `UPDATE netlestirme_adayi SET durum = 'elendi', eleme_nedeni = ?, elenen_kanit_ozeti = kanit_ozeti,
            yeniden_acildi = 0, guncelleme_at = ?, karar_at = ?
            WHERE kume = ? AND durum != 'yazildi'`,
          neden, simdi, simdi, kume,
        );
        if (sonuc.changes > 0) {
          elenenKumeler.push(kume);
          elenenAdayAdedi += sonuc.changes;
          if (kart !== null) this.#onayiKapat(kart, simdi);
        }
      }
    });
    return { elenenKumeler, elenenAdayAdedi };
  }

  geriAl(kumeler: readonly string[], simdi: number): { acilanKumeler: string[]; acilanAdayAdedi: number } {
    const acilanKumeler: string[] = [];
    let acilanAdayAdedi = 0;
    this.db.tx(() => {
      for (const kume of new Set(kumeler)) {
        const sonuc = this.db.run(
          `UPDATE netlestirme_adayi SET durum = 'acik', eleme_nedeni = NULL, elenen_kanit_ozeti = NULL,
            yeniden_acildi = 0, guncelleme_at = ?, karar_at = NULL
            WHERE kume = ? AND durum IN ('elendi', 'ertelendi')`,
          simdi, kume,
        );
        if (sonuc.changes > 0) {
          acilanKumeler.push(kume);
          acilanAdayAdedi += sonuc.changes;
        }
      }
    });
    return { acilanKumeler, acilanAdayAdedi };
  }

  /** Bekleyen önizleme onayını düşürür, kartı taslağa döndürür (erteleme ve eleme). */
  #onayiKapat(kart: KartSatiri, simdi: number): void {
    if (kart.approval_id === null) return;
    this.db.run("UPDATE approval SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'bekliyor'", simdi, kart.approval_id);
    this.db.run(
      `UPDATE netlestirme_karti SET durum = 'taslak', approval_id = NULL, mutation_key = NULL,
        onizleme_hash = NULL, onizleme_json = NULL, guncelleme_at = ? WHERE kume = ?`,
      simdi, kart.kume,
    );
  }

  taslakCoz(s: KartSatiri): NetlestirmeTaslak {
    return NetlestirmeTaslakSemasi.parse(JSON.parse(s.taslak_json));
  }

  onizlemeGorunumuCoz(s: KartSatiri): NetlestirmeOnizleme | null {
    if (s.onizleme_json === null) return null;
    try {
      const ham = JSON.parse(s.onizleme_json) as { onizleme?: unknown };
      const d = NetlestirmeOnizlemeSemasi.safeParse(ham.onizleme);
      return d.success ? d.data : null;
    } catch {
      return null;
    }
  }

  hataCoz(s: KartSatiri): NetlestirmeKartHatasi | null {
    if (s.hata_json === null) return null;
    try {
      const d = NetlestirmeKartHatasiSemasi.safeParse(JSON.parse(s.hata_json));
      return d.success ? d.data : null;
    } catch {
      return null;
    }
  }
}
