import { Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import type { SahneModeli, TerminalIstasyonu, TerminalSahneDurumu, TerminalSahneKarakteri } from '@ofis/sahne-model';
import type { Yer, Yerlesim } from '@ofis/yerlesim';
import { KarakterKumesi } from './kur/karakter.js';
import { don } from './kur/dekorYardim.js';
import { izGuncelle } from './kur/efekt.js';
import { birimKutu } from './kur/geometri.js';
import { birak } from './kur/kume.js';
import type { OfisNesneleri } from './kur/ofis.js';
import type { NoktaEki } from './mantik/etiket.js';
import { pariltiOrani } from './mantik/parilti.js';
import { AYAKTA_KALCA, pozHareketliMi, pozParametreleri } from './mantik/poz.js';
import { karakterVaryanti } from './mantik/renk.js';
import { RENK } from './mantik/sabitler.js';
import { terminalIstasyonNoktasi, terminalMasasi, terminalSahneBaglantisi, terminalSahneDinleyicileri, terminalSonu } from './mantik/terminalIstasyon.js';
import type { TerminalSahneKomutu } from './mantik/terminalIstasyon.js';

const YARDIMCI_SINIRI = 4;
/** Azaltılmış hareket tercihi (parıltı nabzı yerine sabit). */
const AZALTILMIS = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface TerminalIzi {
  readonly istasyon: TerminalIstasyonu;
  readonly bas: number;
  readonly mesh: Mesh;
}

interface CizilecekKarakter extends TerminalSahneKarakteri {
  readonly masa: Yer;
  readonly sira: number;
  readonly yardimci: number;
  readonly fazla: number;
}

function cizilecekler(durum: TerminalSahneDurumu, y: Yerlesim): CizilecekKarakter[] {
  const sonuc: CizilecekKarakter[] = [];
  const masaSayaci = new Map<string, number>();
  for (const oturum of durum.values()) {
    const masa = terminalMasasi(y, oturum.hedefProjeId);
    if (!masa) continue;
    const sira = masaSayaci.get(masa.id) ?? 0;
    masaSayaci.set(masa.id, sira + 1);
    const fazla = Math.max(0, oturum.altAjanlar.size - YARDIMCI_SINIRI);
    sonuc.push({ ...oturum, masa, sira, yardimci: 0, fazla });
    let yardimci = 0;
    for (const ajan of oturum.altAjanlar.values()) {
      sonuc.push({ ...ajan, masa, sira, yardimci: ++yardimci, fazla: 0 });
      if (yardimci === YARDIMCI_SINIRI) break;
    }
  }
  return sonuc;
}

/** Terminal karakterleri ayrı bir örnek kümesinde, aynı poz ve etiket akışıyla çizilir. */
export class TerminalKarakterleri {
  readonly #grup = new Group();
  readonly #izler = new Map<string, TerminalIzi>();
  readonly #noktalar = new Map<string, Vector3>();
  #birakDinleyici?: () => void;
  #kume: KarakterKumesi | null = null;
  #durum: TerminalSahneDurumu | null = null;
  #model: SahneModeli | null = null;
  #modelAl: () => SahneModeli | null = () => null;
  #yerlesim: Yerlesim | null = null;
  #karakterler: readonly CizilecekKarakter[] = [];
  #etiketler: readonly NoktaEki[] = [];
  aktif = false;

  constructor(kok: Group) {
    this.#grup.name = 'terminal-karakterleri';
    kok.add(this.#grup);
  }

  dinle(modelAl: () => SahneModeli | null, cizimIste: (() => void) | undefined): void {
    this.#modelAl = modelAl;
    const dinle = (komut: TerminalSahneKomutu): void => {
      const model = modelAl();
      if (!model) return;
      const onceki = model.terminal;
      if (komut === null) {
        for (const termId of onceki.keys()) this.#oturumuKapat(model, termId);
        this.#grup.visible = false;
        this.#etiketler = [];
      } else if ('olay' in komut) {
        const yeni = model.terminalUygula(komut);
        const oturum = yeni.get(komut.termId);
        if (yeni !== onceki && oturum?.istasyon && (komut.olay.olay === 'PreToolUse' || komut.olay.olay === 'PermissionRequest')) {
          this.#iziBaslat(komut.termId, oturum.istasyon, oturum.ts);
        } else if (!oturum || komut.olay.olay === 'SessionStart') {
          this.#iziBirak(komut.termId);
        }
      } else {
        this.#oturumuKapat(model, komut.termId);
      }
      if (model.terminal !== onceki) cizimIste?.();
    };
    terminalSahneDinleyicileri.add(dinle);
    this.#birakDinleyici = () => { terminalSahneDinleyicileri.delete(dinle); };
    // Yeni modelde oturum yok; katman listeyi tazeleyip başlangıç karelerini gönderir.
    terminalSahneBaglantisi.yenile?.();
  }

  #oturumuKapat(model: SahneModeli, termId: string): void {
    const son = terminalSonu(termId, model.terminal);
    if (son) model.terminalUygula(son);
    this.#iziBirak(termId);
  }

  #iziBaslat(termId: string, istasyon: TerminalIstasyonu, bas: number): void {
    const onceki = this.#izler.get(termId);
    const mesh = onceki?.mesh ?? new Mesh(birimKutu(), new MeshBasicMaterial({ color: RENK.isikIzi, transparent: true, depthWrite: false }));
    if (!onceki) {
      mesh.name = 'terminal-isik-izi';
      mesh.visible = false;
      this.#grup.add(mesh);
    }
    this.#izler.set(termId, { istasyon, bas, mesh });
  }

  #iziBirak(termId: string): void {
    const iz = this.#izler.get(termId);
    if (!iz) return;
    this.#grup.remove(iz.mesh);
    birak(iz.mesh);
    this.#izler.delete(termId);
  }

  #kumeyiYenile(): void {
    const eski = this.#kume;
    if (eski?.idler.length === this.#karakterler.length && eski.idler.every((id, i) => id === this.#karakterler[i]?.karakterId)) return;
    if (eski) {
      this.#grup.remove(eski.grup);
      birak(eski.grup);
    }
    this.#kume = this.#karakterler.length === 0 ? null : new KarakterKumesi(this.#karakterler.map((k) => ({
      id: k.karakterId, gm: false, gomlek: k.yardimci === 0 ? '#c9814f' : '#4fb3c9',
    })));
    if (this.#kume) this.#grup.add(this.#kume.grup);
  }

  /** Etiket planı değiştiyse true. Poz ve iz kare döngüsünde ilerler. */
  yerlestir(model: SahneModeli, y: Yerlesim, ofis: OfisNesneleri, saniye: number): boolean {
    const durum = model.terminal;
    const eski = this.#model;
    this.#model = model;
    // Demo/oynatım ya da kayıt modu sonrası canlı model sıfırdan kurulur; oturumlar listeden yeniden bildirilir.
    if (eski !== null && eski !== model && eski.terminal !== durum && this.#modelAl() === model) terminalSahneBaglantisi.yenile?.();
    let degisti = durum !== this.#durum || (y !== this.#yerlesim && durum.size > 0);
    if (degisti) {
      this.#durum = durum;
      this.#yerlesim = y;
      this.#karakterler = cizilecekler(durum, y);
      this.#kumeyiYenile();
    }
    this.#grup.visible = this.#karakterler.length > 0;
    this.aktif = false;
    if (this.#kume === null && this.#izler.size === 0) {
      if (degisti) this.#etiketler = [];
      return degisti;
    }
    const etiketler: NoktaEki[] = [];
    const kume = this.#kume;
    if (kume) {
      for (const k of this.#karakterler) {
        const ana = k.yardimci === 0;
        const sag = (ana ? 0.62 : ((k.yardimci - 1) % 2) * 0.72) + k.sira * 1.45;
        const geri = ana ? -0.15 : -0.82 - Math.floor((k.yardimci - 1) / 2) * 0.72;
        const { x, z } = don({ ...k.masa, ry: k.masa.yon }, sag, geri);
        const g = k.gosterim;
        const poz = pozParametreleri(g.poz, saniye, karakterVaryanti(k.karakterId).faz);
        const bas = new Vector3();
        kume.yerlestir(k.karakterId, x, z, k.masa.yon, { ...poz, oturuyor: false, kalcaY: AYAKTA_KALCA, bacakSol: 0, bacakSag: 0 }, bas);
        this.#noktalar.set(k.karakterId, bas);
        // Çalışan yanıp söner; nabız sürekli kare ister.
        const oran = pariltiOrani(g.durum, saniye, AZALTILMIS);
        kume.parla(k.karakterId, oran);
        this.aktif ||= pozHareketliMi(g.poz) || oran > 0;
        if (ana) {
          const metin = `${g.balon ?? k.ad}${k.fazla > 0 ? ` · +${k.fazla}` : ''}`;
          etiketler.push({ anahtar: k.karakterId, tur: 'ipucu', metin, x: bas.x, y: bas.y, z: bas.z });
        }
      }
      kume.bitir();
    }
    const simdi = Date.now();
    for (const [termId, iz] of this.#izler) {
      const oturum = durum.get(termId);
      const masa = oturum && terminalMasasi(y, oturum.hedefProjeId);
      const hedef = masa && terminalIstasyonNoktasi(y, masa, iz.istasyon);
      if (oturum && hedef) {
        const b = `${termId}:istasyon`;
        this.#noktalar.set(b, new Vector3(hedef.x, hedef.y, hedef.z));
        if (izGuncelle({ ...ofis, iz: iz.mesh }, { a: oturum.karakterId, b, bas: iz.bas }, simdi, this.#noktalar)) {
          etiketler.push({ anahtar: b, tur: 'ipucu', metin: hedef.ad, x: hedef.x, y: hedef.y + 0.3, z: hedef.z });
          this.aktif = true;
          continue;
        }
      }
      this.#iziBirak(termId);
      degisti = true;
    }
    this.#noktalar.clear();
    this.#etiketler = etiketler;
    return degisti;
  }

  ekler(): readonly NoktaEki[] { return this.#etiketler; }

  birak(): void {
    this.#birakDinleyici?.();
    this.#grup.removeFromParent();
    birak(this.#grup);
  }
}
