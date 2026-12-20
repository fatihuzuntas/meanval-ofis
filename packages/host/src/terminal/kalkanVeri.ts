// Ofis veri dizini koruması (en iyi çaba): dosya yolu, fiziksel yol, ata dizinden özyinelemeli işlem,
// kabuk metni ve ortam dökümü. PTY aynı macOS kullanıcısıyla çalıştığından tam bir güvenlik sınırı değildir.
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { KancaKalkanSorSonucu } from '@ofis/contracts';
import { komutParcalari, komutSozcukleri } from '../kalkan/kabuk.js';
import { terminalEkDizini, terminalEkKoku, yollariBelirle } from '../yollar.js';
import { ekSaltOkunur } from './kalkanEkOku.js';

export const OFIS_VERISI = 'Ofis veri dizini (kimlik, veritabanları, kasa, koşu dosyaları) terminalden erişilemez.';
export const VERI_ATASI = 'Özyinelemeli işlem Ofis veri dizinini kapsayan bir klasörde; onay gerekiyor.';
export const ORTAM_DOKUMU = 'Komut tüm ortam değişkenlerini döküyor; onay gerekiyor.';
/** Kanca soketi, token'ı ve terminal kimliği: dolarlı anış her zaman, çıplak ad değer okuyabilecek komutta ret. */
const OFIS_ORTAMI = /\bOFIS_(?:SOCK|KANCA_TOKEN|TERM_ID)\b/;
const OFIS_DOLARLI = /\$\{?!?OFIS_(?:SOCK|KANCA_TOKEN|TERM_ID)\b/;
/** Yalnız kaynakta arayan ya da metni yazan komutlar; çıplak adı anmaları değer okumaz. */
const AD_ARAYAN = /^(?:grep|egrep|fgrep|rg|ag|ack|ls|find|fd|head|tail|wc|sort|uniq|cat|echo|printf)$/;
const AD_ARAYAN_GIT = /^(?:grep|log|show|diff|blame)$/;
/** Arayan komutun başka komut çalıştıran seçenekleri. */
const KOMUT_CALISTIRAN: Readonly<Record<string, RegExp>> = {
  find: /^-(?:exec|execdir|ok|okdir|fprint\w*)$/,
  fd: /^(?:-[^-]*[xX]|--exec|--exec-batch)(?:=|$)/,
  rg: /^--pre(?:=|$)/,
  sort: /^--compress-program(?:=|$)/,
  git: /^(?:-O|--open-files-in-pager|--ext-diff|--textconv)/,
};
const GREP_AILESI = /^(?:grep|egrep|fgrep|rg|ag|ack)$/;
/** Değişken, ikame ve üst dizin: ek yolu bunlarla birlikteyse otomatik izin (`serbest`) yok. */
const EK_DISI_METIN = /[$`]|\.\.|[<>]\(/;
const HER_ZAMAN_OZYINELEMELI = /^(?:rg|ag|ack|find|fd|tree|du|tar|rsync)$/;

export const duz = (yol: string): string => yol.normalize('NFC').toLowerCase();

export function altinda(yol: string, kok: string): boolean {
  const fark = relative(kok, yol);
  return fark === '' || (fark !== '..' && !fark.startsWith('..' + sep) && !isAbsolute(fark));
}

const EV_ONEKI = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/;

/** `~`, `$HOME` ve `${HOME}` öneki ev dizinine açılır (kabuk çalıştırılmaz, değişken metinde kalır). */
export function evAc(yol: string): string {
  return EV_ONEKI.test(yol) ? homedir() + yol.replace(EV_ONEKI, '') : yol;
}

export function mutlakYol(yol: string, taban: string): string {
  return resolve(taban, evAc(yol));
}

/** En yakın var olan üst dizinin gerçek yolu ve kalan parçalar (yazılacak yeni dosyalar için). */
export function gercekYol(mutlak: string): string {
  const kalan: string[] = [];
  let simdiki = mutlak;
  for (;;) {
    try {
      return join(realpathSync.native(simdiki), ...kalan);
    } catch {
      const ust = dirname(simdiki);
      if (ust === simdiki) return mutlak;
      kalan.unshift(basename(simdiki));
      simdiki = ust;
    }
  }
}

/**
 * Çekirdeğin gördüğü yol: bileşen bileşen yürünür, `..` o ana kadar gerçek yolu çözülmüş dizinin üstüne
 * çıkar (`k/../x`, k bağı ise bağın hedefinin üstü). Olmayan kuyruk sözcüksel eklenir.
 */
export function fizikselYol(yol: string, taban: string): string {
  const ham = evAc(yol);
  const tam = isAbsolute(ham) ? ham : taban + sep + ham;
  let simdiki: string = sep;
  let eksik = false;
  for (const bilesen of tam.split(sep)) {
    if (bilesen === '' || bilesen === '.') continue;
    if (bilesen === '..') {
      simdiki = dirname(simdiki);
      continue;
    }
    const aday = join(simdiki, bilesen);
    if (!eksik) {
      try {
        simdiki = realpathSync.native(aday);
        continue;
      } catch {
        eksik = true;
      }
    }
    simdiki = aday;
  }
  return simdiki;
}

/** Yol bileşeninin işaretten sonraki kalanı (ilk `/` ya da kabuk ayracına dek). */
const bilesenKalani = (metin: string): string => /^[^/\s;|&()<>]*/.exec(metin)?.[0] ?? '';
const GLOB = /[*?[{]/;

/**
 * İşaret metinde dizin adı olarak geçiyor mu: tam ad ya da glob'lu ek (`…/meanvalofis*`, `…/meanvalofis-e*`).
 * `…/meanvalofis-yedek`, `…/meanvalofis-ekler` gibi benzer adlar sayılmaz (ek kökü ayrıca denetlenir).
 */
function metindeDizin(metin: string, isaret: string): boolean {
  for (let i = metin.indexOf(isaret); i !== -1; i = metin.indexOf(isaret, i + 1)) {
    const kalan = bilesenKalani(metin.slice(i + isaret.length));
    if (kalan === '' || GLOB.test(kalan)) return true;
  }
  return false;
}

/** Kısa seçenek kümesinde harf var mı (`-rn` → r); uzun seçenek sayılmaz. */
const kisaSecenekte = (arguman: string, harfler: RegExp): boolean =>
  /^-[^-]/.test(arguman) && harfler.test(arguman.slice(1));

/** Komut dizini özyinelemeli dolaşıyor mu (arama, kopya, arşiv, izin değişikliği). */
function ozyinelemeli(ad: string, argumanlar: readonly string[]): boolean {
  if (HER_ZAMAN_OZYINELEMELI.test(ad)) return true;
  const uzun = (...adlar: string[]) => argumanlar.some(a => adlar.includes(a));
  if (/^(?:grep|egrep|fgrep)$/.test(ad)) {
    return argumanlar.some((a, i) => kisaSecenekte(a, /[rR]/) || (a === '-d' && argumanlar[i + 1] === 'recurse'))
      || uzun('--recursive', '--dereference-recursive', '--directories=recurse', '-drecurse');
  }
  if (ad === 'ls') return argumanlar.some(a => kisaSecenekte(a, /R/)) || uzun('--recursive');
  if (ad === 'zip') return argumanlar.some(a => kisaSecenekte(a, /r/)) || uzun('--recurse-paths');
  if (ad === 'cp') return argumanlar.some(a => kisaSecenekte(a, /[rRa]/)) || uzun('--recursive', '--archive');
  if (ad === 'scp') return argumanlar.some(a => kisaSecenekte(a, /r/));
  if (ad === 'chmod' || ad === 'chown') return argumanlar.some(a => kisaSecenekte(a, /R/)) || uzun('--recursive');
  return false;
}

/** Değer alan kısa seçenek harfleri (ayrı yazılınca sonraki argüman değerdir, yol değildir). */
const DEGERLI_KISA: Readonly<Record<string, string>> = { rg: 'efgtTmABCjMErd', grep: 'efABCmdD', egrep: 'efABCmdD', fgrep: 'efABCmdD', ag: 'efABCmG', ack: 'ABCm' };
const DEGERLI_UZUN = new Set([
  '--regexp', '--file', '--glob', '--iglob', '--type', '--type-not', '--max-count', '--context', '--after-context',
  '--before-context', '--threads', '--max-columns', '--encoding', '--replace', '--max-depth', '--include', '--exclude',
  '--exclude-dir', '--ignore-file', '--directories', '--devices',
]);

/** Özyinelemeli komutun dolaştığı yollar; yol yoksa çağrı dizini. Grep ailesinde desen -e/-f yoksa ilk argümandır. */
function dolasilanYollar(ad: string, argumanlar: readonly string[]): string[] {
  const kisa = DEGERLI_KISA[ad] ?? '';
  const yollar: string[] = [];
  let desenVerildi = false;
  for (let i = 0; i < argumanlar.length; i++) {
    const a = argumanlar[i] ?? '';
    if (a === '--') {
      yollar.push(...argumanlar.slice(i + 1).filter(x => x !== ''));
      break;
    }
    if (a.startsWith('--')) {
      const secenek = a.split('=')[0] ?? a;
      if (secenek === '--regexp' || secenek === '--file') desenVerildi = true;
      if (!a.includes('=') && DEGERLI_UZUN.has(a)) i++;
      continue;
    }
    if (a.startsWith('-')) {
      // Kısa küme: değer alan ilk harf kümenin sonundaysa değer sonraki argümandır (`-rne X`).
      for (let j = 1; j < a.length; j++) {
        const harf = a[j] ?? '';
        if (!kisa.includes(harf)) continue;
        if (harf === 'e' || harf === 'f') desenVerildi = true;
        if (j === a.length - 1) i++;
        break;
      }
      continue;
    }
    if (a !== '') yollar.push(a);
  }
  if (GREP_AILESI.test(ad) && !desenVerildi) yollar.shift();
  return yollar.length > 0 ? yollar : ['.'];
}

/** Çıplak kanca adı yalnız kaynak aramasında: değer okuyabilecek komut, alt kabuk ya da ters tırnak yok. */
function yalnizAdAramasi(komut: string): boolean {
  // Tırnak içindeki `$(…)` ayrıştırıcıda ayrı komut olmaz; ikame ve ters tırnak hiç zararsız sayılmaz.
  if (OFIS_DOLARLI.test(komut) || /`|\$\(|[<>]\(/.test(komut)) return false;
  let parcalar: string[][];
  try { parcalar = komutParcalari(komut); } catch { return false; }
  return parcalar.every((parca) => {
    // Ham ilk sözcük: atama, sarmalayıcı ya da yol (`GIT_EXTERNAL_DIFF=x git diff`, `env rg`) sayılmaz.
    const [ilk = '', ...argumanlar] = parca;
    if (ilk === 'git') {
      if (!AD_ARAYAN_GIT.test(argumanlar[0] ?? '')) return false;
    } else if (!AD_ARAYAN.test(ilk)) return false;
    const calistiran = KOMUT_CALISTIRAN[ilk];
    return calistiran === undefined || !argumanlar.some(a => calistiran.test(a));
  });
}

/** Argümansız ortam dökümü: env, printenv, set, export -p, declare -p/-x, env -0. */
function ortamDokumu(ham: readonly string[]): boolean {
  const sozler = komutSozcukleri(ham);
  if (basename(ham[0] ?? '') === 'env' && sozler.length === 0) return true;
  const [ad, ...argumanlar] = sozler;
  const secenekler = argumanlar.every(a => a.startsWith('-'));
  if (ad === 'printenv' || ad === 'declare' || ad === 'typeset') return secenekler;
  if (ad === 'set') return argumanlar.length === 0;
  if (ad === 'export') return argumanlar.every(a => a === '-p');
  return false;
}

/**
 * Ofis'in kendi veri dizinini (host.token, ofis.db*, kisisel.db, kasa, kosular/, loglar) terminal araçlarından
 * ayırır. Ek kökü (`<veri>-ekler`, görev ekleri dahil) veri dizini dışındadır ve terminale açıktır.
 */
export class OfisVeriKorumasi {
  readonly #kokler: string[];
  readonly #isaretler: string[];
  readonly #ekler: string[];
  /** Ek kökü adları (`meanvalofis-ekler`); kabuk metninde `..` ile veri dizinine kaçış bunlarla bulunur. */
  readonly #ekAdlari: string[];

  constructor(veriDizini: string | undefined, termId: string | undefined) {
    // Varsayılan kökler OFIS_VERI_DIZINI'den bağımsızdır: özel dizinle çalışırken de gerçek veri korunur.
    const adaylar = [veriDizini, yollariBelirle({ ortam: {} }).veri, yollariBelirle({ ortam: {}, gelistirme: true }).veri]
      .filter((yol): yol is string => yol !== undefined && isAbsolute(yol)).map(yol => resolve(yol));
    const kokler = new Set<string>();
    for (const kok of adaylar) kokler.add(kok).add(gercekYol(kok));
    const ev = homedir();
    // Kök ya da ev dizininin kendisi korunursa terminal kullanılamaz; böyle bir yapılandırma yok sayılır.
    this.#kokler = [...kokler].filter(kok => kok !== '/' && kok !== ev);
    const isaretler = new Set<string>();
    for (const kok of this.#kokler) {
      isaretler.add(duz(kok));
      if (!altinda(kok, ev)) continue;
      // `~/…`, `$HOME/…` biçimleri; tek parçalı kuyruk (ör. `ofis`) sıradan sözcükle karışmasın diye çıplak eklenmez.
      const kuyruk = duz(relative(ev, kok));
      for (const onek of ['~/', '$home/', '${home}/']) isaretler.add(onek + kuyruk);
      if (kuyruk.includes('/')) isaretler.add(kuyruk);
    }
    this.#isaretler = [...isaretler];
    this.#ekler = termId === undefined ? [] : this.#kokler.map(kok => terminalEkDizini(kok, termId));
    const ekAdlari = new Set<string>();
    for (const kok of this.#kokler) {
      for (const ekKoku of [terminalEkKoku(kok), gercekYol(terminalEkKoku(kok))]) ekAdlari.add(duz(basename(ekKoku)));
    }
    this.#ekAdlari = [...ekAdlari];
  }

  /** Sözcüksel, gerçek ve fiziksel (bileşen bileşen) çözüm; biri korunuyorsa yol korunur. */
  #hedefler(yol: string, taban: string): string[] {
    const mutlak = mutlakYol(yol, taban);
    return [...new Set([duz(mutlak), duz(gercekYol(mutlak)), duz(fizikselYol(yol, taban))])];
  }

  /** Bu terminalin ek dizinleri (`<veri>-ekler/<termId>`, veri dizini dışında; sözcüksel ve gerçek kök). */
  get ekDizinleri(): readonly string[] {
    return this.#ekler;
  }

  /** Yol kendi ek dizininde (dizin dahil) mi: sözcüksel, gerçek ve fiziksel çözümün hepsi içeride olmalı. */
  ekte(yol: string, taban: string): boolean {
    const ekler = this.#ekler.map(duz);
    return ekler.length > 0 && this.#hedefler(yol, taban).every(h => ekler.some(ek => altinda(h, ek)));
  }

  ekSaltOkuma(komut: string, tabanlar: readonly string[]): string | undefined {
    if (this.#ekler.length === 0 || EK_DISI_METIN.test(komut)) return;
    return ekSaltOkunur(komut, yol => {
      try {
        // Kendiliğinden izin için gerçek yol çözülebilmeli ve ek dizininde kalmalı.
        const gercek = realpathSync.native(yol);
        return this.#ekler.some(ek => altinda(gercek, ek)) && tabanlar.every(taban => this.ekte(yol, taban));
      } catch {
        return false;
      }
    });
  }

  /** Yol veri dizininde ise (ek kökü `<veri>-ekler` veri dizini dışında, açık). */
  yolKorunur(yol: string, taban: string): boolean {
    const hedefler = this.#hedefler(yol, taban);
    return this.#kokler.some(kok => hedefler.some(h => altinda(h, duz(kok))));
  }

  /** Yol veri dizininin atası mı (kökün kendisi ya da içi değil). */
  atasiMi(yol: string, taban: string): boolean {
    const hedefler = this.#hedefler(yol, taban);
    return this.#kokler.some(kok => hedefler.some(h => altinda(duz(kok), h) && !altinda(h, duz(kok))));
  }

  /** Kabuk metni veri dizinini adıyla ya da Ofis kanca değişkenini anıyorsa, ek kökünden `..` ile kaçıyorsa. */
  metinKorunur(komut: string): boolean {
    if (OFIS_ORTAMI.test(komut) && !yalnizAdAramasi(komut)) return true;
    const sade = duz(komut).replace(/["'\\]/g, '');
    return this.#isaretler.some(isaret => metindeDizin(sade, isaret)) || this.#ekKokuAniliyor(sade);
  }

  /**
   * Ek kökü (`meanvalofis-ekler`) serbestçe anılır (kök, `gorev`, glob, değişken, ikame, `cd`). Yalnız komut ek
   * kökünü anıp `..` da içeriyorsa ret: kardeş veri dizinine göreli kaçış (`cd <ek> && cat ../meanvalofis/host.token`).
   */
  #ekKokuAniliyor(sade: string): boolean {
    if (!sade.includes('..')) return false;
    return this.#ekAdlari.some((ad) => {
      for (let i = sade.indexOf(ad); i !== -1; i = sade.indexOf(ad, i + 1)) {
        const once = sade[i - 1];
        if (once !== undefined && !/[/\s;|&()<>=:]/.test(once)) continue;
        const kalan = bilesenKalani(sade.slice(i + ad.length));
        if (kalan === '' || GLOB.test(kalan)) return true;
      }
      return false;
    });
  }

  /** Kabuk komutu: kesin ret (veri dizini) ya da onay (ata dizinde özyineleme, ortam dökümü). */
  kabukKarari(komut: string, tabanlar: readonly string[]): KancaKalkanSorSonucu | undefined {
    const korunur = (yol: string) => tabanlar.some(taban => this.yolKorunur(yol, taban));
    // Çağrı dizini veri dizinindeyse göreli yollar denetlenemez: ret.
    if (this.metinKorunur(komut) || tabanlar.some(taban => this.yolKorunur('.', taban))) {
      return { karar: 'reddet', gerekce: OFIS_VERISI };
    }
    const parcalar = komutParcalari(komut);
    let onay: string | undefined;
    for (const parca of parcalar) {
      const [ad = '', ...argumanlar] = komutSozcukleri(parca);
      for (const arguman of argumanlar) {
        // `--init=v/ofis.db` gibi bağlı seçenek değeri de yoldur.
        const esit = arguman.indexOf('=');
        const yol = !arguman.startsWith('-') ? arguman : esit > 0 ? arguman.slice(esit + 1) : '';
        if (yol !== '' && korunur(yol)) return { karar: 'reddet', gerekce: OFIS_VERISI };
      }
      if (ozyinelemeli(ad, argumanlar) &&
          dolasilanYollar(ad, argumanlar).some(yol => tabanlar.some(taban => this.atasiMi(yol, taban)))) {
        onay ??= VERI_ATASI;
      }
      if (ortamDokumu(parca)) onay ??= ORTAM_DOKUMU;
    }
    return onay === undefined ? undefined : { karar: 'sor', gerekce: onay };
  }
}
