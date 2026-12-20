import { basename } from 'node:path';
import { lsofAyristir, lstartCoz, type KomutCalistirici } from '../surec/gozlem.js';
import type { SimdiOturumu, SimdiSureci } from '@ofis/contracts';

type Saglayici = SimdiOturumu['saglayici'];
export interface GozlenenSurec extends SimdiSureci {
  saglayici: Saglayici | null;
  model: string | null;
  webSureci: boolean;
}
interface PsSureci extends SimdiSureci { comm: string }
export interface PsGozlemi {
  surecler: Map<number, GozlenenSurec>;
  dizinler: Map<number, string>;
}
export type PortGozlemi = Map<string, number[]>;

const PS = '/bin/ps';
const LSOF = '/usr/sbin/lsof';
const TARIH = '[A-Z][a-z]{2}\\s+[A-Z][a-z]{2}\\s+\\d{1,2}\\s+\\d{2}:\\d{2}:\\d{2}\\s+\\d{4}';
const PS_SATIRI = new RegExp(`^\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+(${TARIH})\\s+(.+)$`);
const ARGUMAN_SATIRI = new RegExp(`^\\s*(\\d+)\\s+(${TARIH})\\s+(.+)$`);
const WEB = /^(node|bun|deno|python[\d.]*|ruby|php|nginx|caddy|java|dotnet|go|vite|next-server)$/;
const WRAPPER = [
  /^\/[^\r\n]*\/node_modules\/@anthropic-ai\/claude-code\/cli\.js$/,
  /^\/[^\r\n]*\/node_modules\/@openai\/codex\/bin\/codex\.js$/,
  /^\/(?:opt\/homebrew|usr\/local)\/bin\/(?:claude|codex|agy)$/,
];
const PAKET_CLI = /(?:\/@anthropic-ai\/claude-code\/cli\.js|\/@openai\/codex\/bin\/codex\.js)$/;
const MODELLER: Record<Saglayici, RegExp> = {
  claude: /^(?:opus|sonnet|haiku|claude-(?:opus|sonnet|haiku)(?:-[45])(?:-[0-9]{1,8}){0,3})$/,
  codex: /^(?:gpt-[456](?:\.[0-9]{1,2})?(?:-(?:mini|nano|codex|sol|astra|terra|luna|spark|pro|max)){0,3}|o[134](?:-mini|-pro)?)$/,
  agy: /^gemini-[234](?:\.[0-9]{1,2})?(?:-(?:pro|flash|lite|neon|high|low|preview)){1,4}$/,
};

export const surecAnahtari = (s: Pick<SimdiSureci, 'pid' | 'baslangic'>): string => `${s.pid}:${s.baslangic}`;

function psAyristir(metin: string, uid: number): Map<number, PsSureci> {
  const tablo = new Map<number, PsSureci>();
  for (const satir of metin.split('\n')) {
    const e = PS_SATIRI.exec(satir);
    if (!e || Number(e[4]) !== uid) continue;
    const baslangic = lstartCoz(e[5] ?? '');
    const comm = e[6]?.trim();
    const pid = Number(e[1]);
    if (baslangic === null || !comm || pid <= 0) continue;
    tablo.set(pid, { pid, ppid: Number(e[2]), pgid: Number(e[3]), baslangic, comm });
  }
  return tablo;
}

async function psOku(calistir: KomutCalistirici, uid: number, pidler?: readonly number[]): Promise<Map<number, PsSureci> | null> {
  const secim = pidler === undefined ? ['-axww'] : ['-ww', '-p', pidler.join(',')];
  const r = await calistir(PS, [...secim, '-o', 'pid=,ppid=,pgid=,uid=,lstart=,comm=']);
  if (r.kod !== 0) return null;
  return psAyristir(r.cikti, uid);
}

function saglayiciCoz(comm: string): Saglayici | null {
  if (comm.includes('.app/Contents/MacOS/') || (comm === 'Claude' || comm === 'Codex' || comm === 'Agy')) return null;
  const ad = basename(comm);
  if (ad === 'claude' || ad === 'codex' || ad === 'agy') return ad;
  return null;
}

function argumanOnEkiniAt(komut: string, comm: string): string | null {
  for (const onEk of new Set([comm, basename(comm)])) {
    if (komut === onEk) return '';
    if (komut.startsWith(`${onEk} `)) return komut.slice(onEk.length + 1).trimStart();
  }
  return null;
}

function nodeWrapper(kalan: string): { saglayici: Saglayici; kalan: string } | null {
  const [yol] = kalan.split(/\s+/, 1);
  if (!yol || !WRAPPER.some(desen => desen.test(yol))) return null;
  const paket = PAKET_CLI.exec(yol)?.[0];
  const saglayici = paket?.startsWith('/@anthropic-ai/') ? 'claude'
    : paket ? 'codex' : saglayiciCoz(yol);
  return saglayici === null ? null : { saglayici, kalan: kalan.slice(yol.length).trimStart() };
}

function modelCoz(kalan: string, saglayici: Saglayici): string | null {
  // Argüman sınırları ps'te kaybolur. Yalnız komutun başındaki sabit seçenek okunur.
  const aday = saglayici === 'codex' ? kalan.replace(/^(?:exec|e)\s+/, '').replace(/^-m\s+/, '--model ') : kalan;
  const e = /^--model(?:=|\s+)([a-z0-9.-]{1,60})(?=\s|$)/.exec(aday);
  const model = e?.[1];
  return model && MODELLER[saglayici].test(model) ? model : null;
}

function adaylariAyristir(ham: string, adaylar: ReadonlyMap<number, PsSureci>): Map<number, Pick<GozlenenSurec, 'saglayici' | 'model'>> {
  const sonuc = new Map<number, Pick<GozlenenSurec, 'saglayici' | 'model'>>();
  for (const satir of ham.split('\n')) {
    const e = ARGUMAN_SATIRI.exec(satir);
    if (!e) continue;
    const surec = adaylar.get(Number(e[1]));
    if (!surec || surec.baslangic !== lstartCoz(e[2] ?? '')) continue;
    const kalan = argumanOnEkiniAt(e[3] ?? '', surec.comm);
    if (kalan === null) continue;
    const dogrudan = saglayiciCoz(surec.comm);
    const cli = dogrudan === null ? nodeWrapper(kalan) : { saglayici: dogrudan, kalan };
    if (cli) sonuc.set(surec.pid, { saglayici: cli.saglayici, model: modelCoz(cli.kalan, cli.saglayici) });
  }
  return sonuc;
}

function cwdAyristir(ham: string): Map<number, string> {
  const tablo = new Map<number, string>();
  let pid = 0;
  let cwd = false;
  for (const alan of ham.split('\0')) {
    const satir = alan.replace(/^\n/, '');
    if (satir.startsWith('p')) {
      pid = Number(satir.slice(1));
      cwd = false;
    } else if (satir.startsWith('f')) cwd = satir === 'fcwd';
    else if (pid > 0 && cwd && satir.startsWith('n/') && !/[\r\n]/.test(satir)) {
      tablo.set(pid, satir.slice(1));
    }
  }
  return tablo;
}

const GRUP_BOYU = 100;
function gruplar<T>(liste: readonly T[]): T[][] {
  const sonuc: T[][] = [];
  for (let i = 0; i < liste.length; i += GRUP_BOYU) sonuc.push(liste.slice(i, i + GRUP_BOYU));
  return sonuc;
}

export async function surecleriGozle(calistir: KomutCalistirici, uid: number): Promise<PsGozlemi | null> {
  const tablo = await psOku(calistir, uid);
  if (tablo === null) return null;
  const adaylar = new Map([...tablo].filter(([, s]) => saglayiciCoz(s.comm) !== null || basename(s.comm) === 'node'));
  const surecler = new Map<number, GozlenenSurec>();
  const dizinler = new Map<number, string>();
  for (const s of tablo.values()) {
    const { comm, ...kimlik } = s;
    surecler.set(s.pid, { ...kimlik, saglayici: saglayiciCoz(comm), model: null, webSureci: WEB.test(basename(comm)) });
  }
  for (const p of gruplar([...adaylar.keys()])) {
    const a = await calistir(PS, ['-ww', '-p', p.join(','), '-o', 'pid=,lstart=,command=']);
    if (a.kod !== 0) continue;
    for (const [pid, cli] of adaylariAyristir(a.cikti, adaylar)) {
      const surec = surecler.get(pid);
      if (surec) surecler.set(pid, { ...surec, ...cli });
    }
  }

  const cwdAdaylari = [...surecler.values()].filter(s => s.saglayici !== null || s.webSureci);
  for (const p of gruplar(cwdAdaylari.map(s => s.pid))) {
    const r = await calistir(LSOF, ['-nP', '-a', '-d', 'cwd', '-p', p.join(','), '-F0pfn']);
    const dizin = cwdAyristir(r.cikti);
    if (dizin.size === 0) continue;
    const son = await psOku(calistir, uid, [...dizin.keys()]);
    for (const [pid, yol] of dizin) {
      const s = surecler.get(pid);
      if (s && s.baslangic === son?.get(pid)?.baslangic) dizinler.set(pid, yol);
    }
  }
  return { surecler, dizinler };
}

export async function portlariGozle(calistir: KomutCalistirici, uid: number,
  surecler: ReadonlyMap<number, SimdiSureci>): Promise<PortGozlemi | null> {
  const r = await calistir(LSOF, ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn']);
  if (r.kod !== 0 && r.kod !== 1) return null;
  const dinleyenler = lsofAyristir(r.cikti);
  if (r.kod !== 0 && dinleyenler.size === 0) return null;
  const adaylar = [...dinleyenler.keys()].filter(pid => surecler.has(pid));
  const sonuc: PortGozlemi = new Map();
  for (const p of gruplar(adaylar)) {
    const son = await psOku(calistir, uid, p);
    if (son === null) return null;
    for (const pid of p) {
      const s = surecler.get(pid);
      const portlar = dinleyenler.get(pid)?.portlar ?? [];
      if (s && s.baslangic === son.get(pid)?.baslangic && portlar.length > 0) sonuc.set(surecAnahtari(s), portlar);
    }
  }
  return sonuc;
}

export function ataBul<T>(s: SimdiSureci, tablo: ReadonlyMap<number, SimdiSureci>,
  eslesme: (ata: SimdiSureci) => T | undefined): T | undefined {
  const gorulen = new Set([s.pid]);
  let cocuk = s;
  for (;;) {
    const ata = tablo.get(cocuk.ppid);
    if (!ata || gorulen.has(ata.pid) || ata.baslangic > cocuk.baslangic) return undefined;
    const bulunan = eslesme(ata);
    if (bulunan !== undefined) return bulunan;
    gorulen.add(ata.pid);
    cocuk = ata;
  }
}
