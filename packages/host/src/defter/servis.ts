// Proje defteri servisi: otomatik + elle satırları birleştirir, elle girdileri revizyon denetimiyle yazar.
import { realpath } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  DEFTER_LISTE_VARSAYILAN, type DefterKaydetParams, type DefterKaydetSonucu, type DefterListeParams,
  type DefterListeSonucu, type DefterSatiri, type DefterSilParams, type DefterSilSonucu, type OfisYaml, type ProjeTanimi,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { varsayilanCalistirici, type KomutCalistirici } from '../surec/gozlem.js';
import { projeKoku } from '../yasam/git.js';
import { gitIlkOku, gitIlkYaz, tasEkle, tasGuncelle, tasListele, tasSil } from './depo.js';
import { DefterHatasi } from './hata.js';
import {
  akisBirlestir, gitIlkSatiri, otomatikOkuyucular, otomatikSatirlar, sirala, type KaynakOkuyucu,
} from './otomatik.js';
import { sorguSozcukleri, sorguyaUyar } from './sorgu.js';

export interface DefterSecenekleri {
  db: Db;
  etkin: () => OfisYaml | null;
  ofisYamlYolu: string;
  simdi?: () => number;
  /** İlk commit zamanı (ms); yoksa null. Varsayılan: sertleştirilmiş yerel git. */
  ilkCommit?: (yol: string) => Promise<number | null>;
}

export const GIZLI_DEFTER: DefterListeSonucu = { gizli: true, satirlar: [], panel: null, sonraki: null };

/** S4 deseni (yasam/git.ts): kanca, fsmonitor, kimlik yardımcısı ve ağ kapalı; çalışma ağacı işlenmez. */
export async function ilkCommitZamani(yol: string, calistir?: KomutCalistirici): Promise<number | null> {
  try {
    const kok = await realpath(yol);
    const calis = calistir ?? varsayilanCalistirici({
      LC_ALL: 'C', PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_CEILING_DIRECTORIES: dirname(kok),
    }, 5000);
    const sonuc = await calis('/usr/bin/git', [
      '--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'diff.external=',
      '-c', 'core.pager=cat', '-c', 'credential.helper=', '-c', 'core.sshCommand=false',
      '-c', 'protocol.allow=never', 'log', '--max-parents=0', '--format=%ct', 'HEAD',
    ], kok);
    if (sonuc.kod !== 0) return null;
    const zamanlar = sonuc.cikti.split('\n').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map((s) => Number(s) * 1000);
    const en = zamanlar.length === 0 ? null : Math.min(...zamanlar);
    return en !== null && Number.isSafeInteger(en) ? en : null;
  } catch {
    return null;
  }
}

/** Sıralı adaylardan sayfa; dış imleç kullanıcıya dönen son satırdan. */
function sayfaSonucu(sirali: DefterSatiri[], limit: number, panel: DefterListeSonucu['panel']): DefterListeSonucu {
  const sayfa = sirali.slice(0, limit);
  const devam = sirali.length > limit;
  return {
    gizli: false,
    satirlar: sayfa,
    panel,
    sonraki: devam ? (sayfa.at(-1)?.zaman ?? null) : null,
    sonrakiId: devam ? (sayfa.at(-1)?.id ?? null) : null,
  };
}

export class DefterServisi {
  /** Bu süreçte denenip commit bulunamayan proje+yol çiftleri (her listede git çalışmasın). */
  readonly #denendi = new Set<string>();

  constructor(private readonly sec: DefterSecenekleri) {}

  async liste(p: DefterListeParams): Promise<DefterListeSonucu> {
    const ayar = this.sec.etkin();
    const proje = this.#proje(ayar, p.projeId);
    // `(zaman,id)` imleci: sorgular `zaman < ust` döner; aynı ms için bir fazla alıp bellekte kimliğe göre süzülür.
    const once = p.once;
    const kimlikli = once !== undefined && p.oncekiId !== undefined;
    const ust = once === undefined ? undefined : kimlikli ? once + 1 : once;
    const sozcukler = sorguSozcukleri(p.sorgu);
    const limit = p.limit ?? DEFTER_LISTE_VARSAYILAN;
    const kaynakImleci = kimlikli ? { once, oncekiId: p.oncekiId ?? '' } : undefined;
    const ilk = await this.#gitIlk(p.projeId, proje);
    const oncekiId = p.oncekiId;
    const imlectenSonra = (s: DefterSatiri): boolean => !kimlikli || s.zaman < (once ?? 0) || s.id < (oncekiId ?? '');
    const gitIlk = ilk !== null && ilk < (ust ?? Number.MAX_SAFE_INTEGER) ? [gitIlkSatiri(p.projeId, ilk)] : [];
    const coolify = proje.canli?.coolify;
    const panel = coolify === undefined ? null : { panelId: coolify.panel, uygulama: coolify.uygulama ?? null };
    if (sozcukler.length > 0) {
      // Aramalı: kaynaklar partilerle defter sırasında birleştirilir; limit + 1 eşleşme kesinleşince durulur.
      const okuyucular: KaynakOkuyucu[] = [
        ...otomatikOkuyucular(this.sec.db, p.projeId, ayar), (o, s, i) => tasListele(this.sec.db, p.projeId, o, s, i),
      ];
      const eslesen = akisBirlestir(
        okuyucular, ust, kaynakImleci, gitIlk.filter(imlectenSonra), (s) => sorguyaUyar(s, sozcukler), limit + 1,
      );
      return sayfaSonucu(eslesen, limit, panel);
    }
    // Aramasız her sayfada imleçten sonraki en yeni limit + 1 satır her kaynaktan yeter; imleç SQL'de, sınırdan önce uygulanır.
    const kaynakSiniri = limit + 1;
    const satirlar = [
      ...otomatikSatirlar(this.sec.db, p.projeId, ust, ayar, kaynakSiniri, kaynakImleci),
      ...tasListele(this.sec.db, p.projeId, ust, kaynakSiniri, kaynakImleci),
    ];
    return sayfaSonucu(sirala([...satirlar, ...gitIlk].filter(imlectenSonra)), limit, panel);
  }

  kaydet(p: DefterKaydetParams): DefterKaydetSonucu {
    const ayar = this.sec.etkin();
    this.#proje(ayar, p.projeId);
    if (p.girdi.tur === 'sunucu') {
      const panelId = p.girdi.panelId;
      if (!(ayar?.ortamlar?.coolify ?? []).some((c) => c.id === panelId)) throw new DefterHatasi('panel_yok');
    }
    const tas = { projeId: p.projeId, zaman: p.zaman, baslik: p.baslik, girdi: p.girdi };
    const simdi = this.#simdi();
    if (p.id === undefined) return tasEkle(this.sec.db, tas, simdi);
    // Şema güncellemede revizyonu zorunlu kılar.
    const revizyon = p.revizyon ?? 0;
    return { id: p.id, revizyon: tasGuncelle(this.sec.db, p.id, revizyon, tas, simdi) };
  }

  sil(p: DefterSilParams): DefterSilSonucu {
    return { id: p.id, silindi: tasSil(this.sec.db, p.id, p.revizyon) };
  }

  #proje(ayar: OfisYaml | null, projeId: string): ProjeTanimi {
    const projeler = ayar?.projeler;
    const proje = projeler && Object.hasOwn(projeler, projeId) ? projeler[projeId] : undefined;
    if (proje === undefined) throw new DefterHatasi('proje_yok');
    return proje;
  }

  async #gitIlk(projeId: string, proje: ProjeTanimi): Promise<number | null> {
    const onbellek = gitIlkOku(this.sec.db, projeId);
    if (!proje.yol) return onbellek?.zaman ?? null;
    const yol = projeKoku(proje.yol, this.sec.ofisYamlYolu);
    if (onbellek !== null && onbellek.yol === yol) return onbellek.zaman;
    const anahtar = `${projeId}\0${yol}`;
    if (this.#denendi.has(anahtar)) return null;
    this.#denendi.add(anahtar);
    const zaman = await (this.sec.ilkCommit ?? ilkCommitZamani)(yol);
    if (zaman === null) return null;
    gitIlkYaz(this.sec.db, projeId, { yol, zaman }, this.#simdi());
    return zaman;
  }

  #simdi(): number {
    return (this.sec.simdi ?? Date.now)();
  }
}
