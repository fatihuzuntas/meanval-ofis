// Artefakt toplayıcı (plan §23.4, M3 kabul 16): koşu sonrası, YALNIZ izinli çıktı köklerinden dosya toplar.
// - Yol kaynağı: adaptörün dosya olayı / doğrulanmış sonuç alanı (`adaylar`) ya da açık çıktı dizini taraması.
// - Her yol: realpath (symlink çözülür) izinli kökün içinde, düz dosya, > 0 bayt, MIME başlıktan, boyut sınırlı.
// - Kopya `ciktilar/<taskId>/assets/<id>.<mime uzantısı>`; kaynak köklere ve proje dizinine YAZILMAZ.
// - Dış eylem (push, mesaj, deploy, onay, outbox) otomatik OLUŞMAZ: bu modül yalnız dosya + artifact satırı yazar.
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readdir, realpath, rename, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { ArtifactKaydi } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { OlayYazici } from '../olayYazici.js';
import { ArtifactDeposu } from './depo.js';
import { KOKLAMA_BAYTI, mimeKokla } from './mime.js';

export const EN_COK_BAYT = 64 * 1024 * 1024;
const TARAMA_DERINLIGI = 3;
const TARAMA_DOSYA_SINIRI = 500;
const KIMLIK_DESENI = /^[A-Za-z0-9_-]{1,100}$/;
const KOPYA_BLOK = 1024 * 1024;

export type ToplamaHataKodu =
  | 'yol_mutlak_degil' | 'kok_disi' | 'yok' | 'duz_dosya_degil' | 'bos' | 'cok_buyuk'
  | 'mime_taninmadi' | 'degisti' | 'pencere_disi' | 'okunamadi';

export interface ToplamaHatasi {
  kod: ToplamaHataKodu;
  /** Yalnız dosya adı (taban ad); tam yol dönmez. */
  ad: string;
}

export interface ToplamaGirdisi {
  runId: string;
  taskId: string;
  projectId?: string | null;
  provider: 'claude' | 'codex' | 'agy' | 'demo';
  requestedModel?: string | null;
  effectiveModel?: string | null;
  parentArtifactId?: string | null;
  /** Koşunun çıktı kökleri (mutlak). Aday yollar ve tarama yalnız bunların içinde geçerlidir. */
  izinliKokler: readonly string[];
  /** Adaptör dosya olayından / doğrulanmış sonuç alanından gelen yollar. Serbest metin yolu BURAYA konmaz. */
  adaylar?: readonly string[];
  /** true: izinli kökleri tara (derinlik 3, en çok 500 dosya). */
  tara?: boolean;
  /** Koşu penceresi: yalnız bu aralıkta değişmiş dosyalar koşunun çıktısı sayılır. */
  pencere?: { baslangicMs: number; bitisMs: number };
}

export interface ToplamaSonucu {
  toplanan: ArtifactKaydi[];
  /** Aynı koşuda aynı hash zaten toplanmış. */
  tekrar: number;
  hatalar: ToplamaHatasi[];
}

export interface ArtifactToplayiciSecenekleri {
  db: Db;
  /** Host `ciktilar` kökü (mutlak). */
  ciktilarDizini: string;
  yayinci?: Pick<OlayYazici, 'yaz'>;
  saat?: () => number;
  id?: () => string;
  enCokBayt?: number;
}

const tabanAd = (yol: string): string => yol.split(sep).pop() ?? yol;

function icindeMi(kok: string, yol: string): boolean {
  const g = relative(kok, yol);
  return g === '' || (!g.startsWith('..') && !isAbsolute(g));
}

export class ArtifactToplayici {
  readonly #o: ArtifactToplayiciSecenekleri;
  readonly #depo: ArtifactDeposu;

  constructor(secenekler: ArtifactToplayiciSecenekleri) {
    this.#o = secenekler;
    this.#depo = new ArtifactDeposu(secenekler.db);
  }

  get depo(): ArtifactDeposu {
    return this.#depo;
  }

  async topla(g: ToplamaGirdisi): Promise<ToplamaSonucu> {
    if (!KIMLIK_DESENI.test(g.taskId)) throw new Error('Geçersiz taskId');
    if (!this.#depo.kosuVarMi(g.runId)) throw new Error('Koşu kaydı yok');
    await mkdir(this.#o.ciktilarDizini, { recursive: true, mode: 0o700 });
    const cikti = await realpath(this.#o.ciktilarDizini);
    const kokler: string[] = [];
    for (const k of g.izinliKokler) {
      if (!isAbsolute(k)) continue;
      const gercek = await realpath(k).catch(() => null);
      // Host çıktı dizinini kök yapmak kendi kopyalarını yeniden toplatır.
      if (gercek !== null && !icindeMi(cikti, gercek) && !icindeMi(gercek, cikti)) kokler.push(gercek);
    }
    const sonuc: ToplamaSonucu = { toplanan: [], tekrar: 0, hatalar: [] };
    const yollar = new Set<string>(g.adaylar ?? []);
    if (g.tara === true) for (const k of kokler) for (const y of await this.#tara(k)) yollar.add(y);

    for (const yol of yollar) {
      const sonuc1 = await this.#bir(g, yol, kokler, cikti);
      if (sonuc1 === 'tekrar') sonuc.tekrar += 1;
      else if ('kod' in sonuc1) sonuc.hatalar.push(sonuc1);
      else sonuc.toplanan.push(sonuc1);
    }
    return sonuc;
  }

  async #tara(kok: string): Promise<string[]> {
    const bulunan: string[] = [];
    const yurut = async (dizin: string, derinlik: number): Promise<void> => {
      if (derinlik > TARAMA_DERINLIGI || bulunan.length >= TARAMA_DOSYA_SINIRI) return;
      let girdiler;
      try {
        girdiler = await readdir(dizin, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of girdiler) {
        if (bulunan.length >= TARAMA_DOSYA_SINIRI) return;
        const tam = join(dizin, e.name);
        // Symlink izlenmez (köken dışına çıkış).
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) await yurut(tam, derinlik + 1);
        else if (e.isFile()) bulunan.push(tam);
      }
    };
    await yurut(kok, 0);
    return bulunan;
  }

  async #bir(g: ToplamaGirdisi, yol: string, kokler: readonly string[], cikti: string): Promise<ArtifactKaydi | 'tekrar' | ToplamaHatasi> {
    const ad = tabanAd(yol);
    const hata = (kod: ToplamaHataKodu): ToplamaHatasi => ({ kod, ad });
    if (!isAbsolute(yol)) return hata('yol_mutlak_degil');
    const gercek = await realpath(yol).catch(() => null);
    if (gercek === null) return hata('yok');
    if (!kokler.some((k) => icindeMi(k, gercek))) return hata('kok_disi');
    if (icindeMi(cikti, gercek)) return hata('kok_disi');

    let kaynak;
    try {
      kaynak = await open(gercek, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch {
      return hata('okunamadi');
    }
    const id = (this.#o.id ?? randomUUID)();
    const assets = join(cikti, g.taskId, 'assets');
    let gecici: string | null = null;
    try {
      const st = await kaynak.stat();
      if (!st.isFile()) return hata('duz_dosya_degil');
      if (st.size === 0) return hata('bos');
      if (st.size > (this.#o.enCokBayt ?? EN_COK_BAYT)) return hata('cok_buyuk');
      if (g.pencere !== undefined && (st.mtimeMs < g.pencere.baslangicMs || st.mtimeMs > g.pencere.bitisMs)) return hata('pencere_disi');

      const bas = Buffer.alloc(Math.min(st.size, KOKLAMA_BAYTI));
      const { bytesRead } = await kaynak.read(bas, 0, bas.length, 0);
      const bilgi = mimeKokla(bas.subarray(0, bytesRead));
      if (bilgi === null) return hata('mime_taninmadi');

      await mkdir(assets, { recursive: true, mode: 0o700 });
      const hedef = join(assets, `${id}.${bilgi.uzanti}`);
      gecici = `${hedef}.tmp`;
      const cikis = await open(gecici, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      const hash = createHash('sha256');
      let toplam = 0;
      try {
        const blok = Buffer.alloc(KOPYA_BLOK);
        for (;;) {
          const { bytesRead: n } = await kaynak.read(blok, 0, blok.length, toplam);
          if (n === 0) break;
          const parca = blok.subarray(0, n);
          hash.update(parca);
          await cikis.write(parca);
          toplam += n;
        }
      } finally {
        await cikis.close();
      }
      // Kopya sırasında dosya değiştiyse başarı sayılmaz.
      if (toplam !== st.size) return hata('degisti');
      const ozet = hash.digest('hex');
      if (this.#depo.hashVarMi(g.runId, ozet)) return 'tekrar';

      await rename(gecici, hedef);
      gecici = null;
      const kayit: ArtifactKaydi = {
        id,
        runId: g.runId,
        projectId: g.projectId ?? null,
        kind: bilgi.kind,
        sourcePath: gercek,
        localPath: hedef,
        mime: bilgi.mime,
        size: toplam,
        hash: ozet,
        width: bilgi.width,
        height: bilgi.height,
        producerProvider: g.provider,
        requestedModel: g.requestedModel ?? null,
        effectiveModel: g.effectiveModel ?? null,
        parentArtifactId: g.parentArtifactId ?? null,
        createdAt: (this.#o.saat ?? Date.now)(),
      };
      try {
        this.#depo.ekle(kayit);
      } catch (e) {
        await rm(hedef, { force: true });
        throw e;
      }
      this.#o.yayinci?.yaz({
        type: 'artifact.created', ts: kayit.createdAt, artifactId: kayit.id, runId: kayit.runId, kind: kayit.kind,
        mime: kayit.mime, size: kayit.size,
      });
      return kayit;
    } finally {
      await kaynak.close();
      if (gecici !== null) await rm(gecici, { force: true });
    }
  }
}
