// Senaryo PLT-12: dış Claude/agy oturumu ziyaretçi olarak görünür. Gerçek Şu An servisi + gerçek `simdi.durum` işleyicisi
// + gerçek kayıt modu çıkış hattı (cikisaHazirla); sahte `ps`/`lsof` çıktısı. Host soketi yok: `hostBaslat` Şu An servisine
// komut çalıştırıcı dikişi vermiyor (bkz. rapor), bu yüzden servis ve RPC kaydı doğrudan kurulur.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SimdiDurumSonucuSemasi, type Metod, type Olay } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { sozlukOlustur } from '../../src/cikis/sozluk.js';
import type { Isleyici, IstekBaglami } from '../../src/ipc/tipler.js';
import { simdiMetotlariKaydet } from '../../src/simdi/rpc.js';
import { simdiServisiKur } from '../../src/simdi/servis.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { AN, m5Ayar, m5Db } from '../simdi/kurulum.js';

const START = 'Sun Nov 22 06:00:00 2026';
const KOK = '/sahte/KANARYA-musteri-klasoru';
const SIR = 'KANARYA-ARGV-7731';
// Sıfır genişlikli ve yön değiştiren karakterler ile NUL: ekrana ya da olaya sızmamalı.
const HAYALET_KODLARI = [0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0xfeff];
/** NUL ve diğer denetim karakterleri (satır sonu hariç) ile sıfır genişlikli ya da yön değiştiren karakter içerir mi. */
const hayaletli = (metin: string): boolean => [...metin].some((c) => {
  const k = c.codePointAt(0) ?? 0;
  return (k < 0x20 && k !== 0x0a && k !== 0x09) || HAYALET_KODLARI.includes(k);
});
const GIZLI = /KANARYA|kuzey-site|sahte|yabanci|musteri-klasoru/;
const BAGLAM: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi',
  kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
};

let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'plt12-')); });
afterEach(async () => { await rm(home, { recursive: true, force: true }); });

/** Sahte ps/lsof: `acik` içindeki PID'ler canlıdır; 10 tam proje kökünde, 11 yabancı bir klasörde. */
function sahteSistem(acik: () => number[]): KomutCalistirici {
  const tum: [number, string][] = [[10, '/Users/sahte/.local/bin/claude'], [11, '/opt/homebrew/bin/agy']];
  return async (dosya, args) => {
    const pidler = args.includes('-p') ? (args[args.indexOf('-p') + 1] ?? '').split(',').map(Number) : null;
    if (dosya === '/bin/ps') {
      const canli = tum.filter(([pid]) => acik().includes(pid) && (pidler === null || pidler.includes(pid)));
      return { kod: 0, cikti: canli.map(([pid, comm]) => args.includes('pid=,lstart=,command=')
        ? `${pid} ${START} ${comm} --token=${SIR}${String.fromCodePoint(0x200b, 0x202e)}`
        : `${pid} 1 ${pid} 501 ${START} ${comm}`).join('\n') };
    }
    if (args.includes('cwd')) {
      return { kod: 0, cikti: (pidler ?? []).map((id) => `p${id}\0\nfcwd\0n${id === 10 ? KOK : '/yabanci'}\0\n`).join('') };
    }
    return { kod: 0, cikti: '' };
  };
}

function kur() {
  const db = m5Db();
  const veri = m5Ayar({ projeler: { 'kuzey-site': { kurum: 'meanval', yol: KOK } } });
  let acik = [10, 11];
  let simdi = AN;
  const olaylar: Olay[] = [];
  const servis = simdiServisiKur({
    db, etkin: () => veri, kosularDizini: home, saat: () => simdi, uid: 501, calistir: sahteSistem(() => acik),
    yazici: { yaz: (o) => { olaylar.push(o); } },
  });
  const mod = new KayitModu({ takmaAdlar: () => sozlukOlustur(veri) });
  const isleyiciler = new Map<Metod, Isleyici>();
  simdiMetotlariKaydet({ metotKaydet: (ad: Metod, fn: Isleyici) => { isleyiciler.set(ad, fn); } }, servis, {
    acik: () => mod.acik, etkin: () => veri, opakAd: (tur, gercek) => mod.opakAd(tur, gercek),
  });
  const durum = async () => {
    const fn = isleyiciler.get('simdi.durum');
    if (!fn) throw new Error('Metot kaydolmadı');
    const baslangic = mod.anlik();
    const ham = await fn({}, BAGLAM);
    const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r1', ok: true, result: ham }, baslangic }, mod);
    if (!y.ok) throw new Error(`Çıkış hata verdi: ${y.hata.kod}`);
    return SimdiDurumSonucuSemasi.parse(y.result);
  };
  /** Olayı UI'a giden çerçeve olarak süzer (kayıt modunda sözlük + olay görünümü). */
  const cerceve = (o: Olay) => cikisaHazirla({ tur: 'olay', abonelikId: 'a1', olay: { ...o, id: 1 } as never }, mod);
  return {
    servis, mod, olaylar, durum, cerceve, db,
    kapat: () => { acik = []; db.kapat(); },
    kaybol: (pidler: number[]) => { acik = pidler; simdi += 60_000; },
  };
}

describe('PLT-12 dış Claude/agy oturumu ziyaretçi olarak görünür', () => {
  it('geldi/gitti olayı yalnız sağlayıcı ve proje taşır; PID, argv, klasör ve hayalet karakter yok', async () => {
    const k = kur();
    try {
      await k.servis.gozle(true);
      const geldi = k.olaylar.filter((o) => o.type === 'ziyaretci.geldi') as unknown as Record<string, unknown>[];
      expect(geldi.map((o) => o['saglayici']).sort()).toEqual(['agy', 'claude']);
      // Yalnız proje klasöründeki claude projeyle eşleşir; yabancı klasördeki agy projesizdir.
      expect(geldi.find((o) => o['saglayici'] === 'claude')).toMatchObject({ projeId: 'kuzey-site' });
      expect(geldi.find((o) => o['saglayici'] === 'agy')).not.toHaveProperty('projeId');
      for (const o of geldi) expect(Object.keys(o).sort()).toEqual(expect.arrayContaining(['saglayici', 'ts', 'type']));
      expect(JSON.stringify(geldi)).not.toMatch(/pid|ppid|argv|token|KANARYA|sahte|yabanci|\/Users/i);

      // Oturum listesi: dış kapsam, argv yok, hayalet karakter yok.
      const d = await k.durum();
      const dis = d.sessions.filter((s) => s.kapsam === 'dis' && s.durum === 'acik');
      expect(dis.map((s) => s.saglayici).sort()).toEqual(['agy', 'claude']);
      // Mod kapalıyken tam proje kökü görünür; yabancı klasör null. Kayıt modu testi bu fark üzerinden anlam taşır.
      expect(dis.find((s) => s.saglayici === 'claude')?.cwd).toBe(KOK);
      expect(dis.find((s) => s.saglayici === 'agy')?.cwd).toBeNull();
      expect(JSON.stringify(d)).not.toContain(SIR);
      expect(hayaletli(JSON.stringify(d))).toBe(false);
      // Aynı süreçler: yeni olay yok.
      k.kaybol([10, 11]);
      await k.servis.gozle(true);
      expect(k.olaylar.filter((o) => o.type === 'ziyaretci.geldi')).toHaveLength(2);

      // Claude kapanır: yalnız onun gitti olayı yazılır.
      k.kaybol([11]);
      await k.servis.gozle(true);
      expect(k.olaylar.filter((o) => o.type === 'ziyaretci.gitti')).toEqual([
        expect.objectContaining({ type: 'ziyaretci.gitti', saglayici: 'claude', projeId: 'kuzey-site' }),
      ]);
      expect(hayaletli(JSON.stringify(k.olaylar))).toBe(false);
    } finally {
      k.kapat();
    }
  });

  it('kayıt modunda simdi.durum cwd taşımaz, kimlikler opaktır; olay çerçevesinde proje adı ve klasör yoktur', async () => {
    const k = kur();
    try {
      k.mod.ayarla(true);
      await k.servis.gozle(true);
      const d = await k.durum();
      const dis = d.sessions.filter((s) => s.kapsam === 'dis');
      expect(dis).toHaveLength(2);
      for (const s of dis) expect(s.cwd).toBeNull();
      // Eşleşen proje kimliği takma adla gelir (sözlük), gerçek kimlik ve klasör adı yok.
      expect(dis.find((s) => s.saglayici === 'claude')?.projeId).toBe('Proje 1');
      expect(JSON.stringify(d)).not.toMatch(GIZLI);
      expect(hayaletli(JSON.stringify(d))).toBe(false);
      expect(JSON.stringify(d)).not.toContain(SIR);

      // Olay çerçevesi: gerçek proje kimliği takma adla; gizli metin yok.
      const geldi = k.olaylar.filter((o) => o.type === 'ziyaretci.geldi');
      expect(geldi).toHaveLength(2);
      const cerceveler = geldi.map((o) => k.cerceve(o));
      expect(cerceveler.every((c) => c !== null)).toBe(true);
      expect(JSON.stringify(cerceveler)).not.toMatch(GIZLI);
      expect(hayaletli(JSON.stringify(cerceveler))).toBe(false);
      const claude = cerceveler.map((c) => c?.olay as Record<string, unknown>).find((o) => o['saglayici'] === 'claude');
      expect(claude?.['projeId']).toBe('Proje 1');

      // Süreç kaybolunca gitti olayı da aynı takma adı taşır.
      k.kaybol([11]);
      await k.servis.gozle(true);
      const gitti = k.olaylar.filter((o) => o.type === 'ziyaretci.gitti').map((o) => k.cerceve(o));
      expect(gitti).toHaveLength(1);
      expect(JSON.stringify(gitti)).not.toMatch(GIZLI);
      expect(gitti[0]?.olay).toMatchObject({ type: 'ziyaretci.gitti', saglayici: 'claude', projeId: 'Proje 1' });
    } finally {
      k.kapat();
    }
  });
});
