// Profil okunurken görev ek yolları: eski `<veri>/ekler/<g>` yolu yeni köke çevrilir; ek kökünde zinciri bozuk,
// dosyasız ya da kök/`gorev`/terminal dizini olan girdi düşer. Koşuya veri dizini ya da ek kökünün tamamı verilmez.
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { headlessArgumanlari, resumeArgumanlari } from '../../src/adapters/codex/argumanlar.js';
import { eskiEkYolunuCevir, profilEkYollari } from '../../src/ekler/gorevDizini.js';
import { SabitProfilSemasi, profilOku, profilYaz, tanimKur, type SabitProfil } from '../../src/orkestrasyon/profil.js';
import { gorevEkDizini, gorevEkKoku, terminalEkDizini, terminalEkKoku } from '../../src/yollar.js';

let kok: string;
let veri: string;
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'ofis-profil-ek-'));
  veri = join(kok, 'veri');
});
afterEach(async () => { await rm(kok, { recursive: true, force: true }); });

const TABAN = {
  surum: 1, calisanId: 'yazar', projeId: null, kurumId: null, saglayici: 'claude', hesapId: 'h', model: 'sonnet',
  erisim: 'tam', kalkan: true, cwd: '/x', ekDizinler: [], tavan: { maxTurns: 5, zamanAsimiDk: 10 }, configOzeti: null,
  yetenekProfili: {
    tasiyici: { kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false },
    yetenek: null,
  },
};

async function ekDosyasi(gorevId: string, ad = '1-abcdef12.png'): Promise<string> {
  const d = gorevEkDizini(veri, gorevId);
  await mkdir(d, { recursive: true, mode: 0o700 });
  await writeFile(join(d, ad), 'x', { mode: 0o600 });
  return join(d, ad);
}

it('eski yol çevrilir; gelen, iç içe ve başka yol aynen kalır', () => {
  expect(eskiEkYolunuCevir(join(veri, 'ekler', 'g1', '1-abcdef12.png'), veri))
    .toBe(join(gorevEkDizini(veri, 'g1'), '1-abcdef12.png'));
  expect(eskiEkYolunuCevir(join(veri, 'ekler', 'g1'), veri)).toBe(gorevEkDizini(veri, 'g1'));
  for (const yol of [join(veri, 'ekler', 'gelen', 'a'), join(veri, 'ekler', 'g1', 'x', 'y'), '/baska/yol', join(veri, 'ekler', '..', 'host.token')]) {
    expect(eskiEkYolunuCevir(yol, veri)).toBe(yol);
  }
});

it('ek kökündeki uygunsuz girdiler düşer, dışındakiler kalır', async () => {
  const iyi = await ekDosyasi('g1');
  const tuzak = join(kok, 'tuzak');
  await mkdir(join(tuzak), { recursive: true });
  await symlink(tuzak, gorevEkDizini(veri, 'g2'));
  const s = profilEkYollari(
    [iyi, join(gorevEkDizini(veri, 'g1'), '2-00000000.png'), join(gorevEkDizini(veri, 'g2'), '1-abcdef12.png')],
    [gorevEkDizini(veri, 'g1'), gorevEkDizini(veri, 'g2'), gorevEkKoku(veri), terminalEkKoku(veri),
      terminalEkDizini(veri, 'a1b2'), gorevEkDizini(veri, 'yok'), '/proje/baska'],
    veri,
  );
  expect(s).toEqual({ ekler: [iyi], ekDizinler: [gorevEkDizini(veri, 'g1'), '/proje/baska'] });
});

it('profilOku eski profili yeni köke çevirir; claude, agy ve codex tanımı veri dizinini içermez', async () => {
  const yeni = await ekDosyasi('g1');
  const kosular = join(veri, 'kosular');
  const eskiYol = join(veri, 'ekler', 'g1', '1-abcdef12.png');
  for (const saglayici of ['claude', 'agy', 'codex'] as const) {
    const p: SabitProfil = SabitProfilSemasi.parse({ ...TABAN, saglayici, ekler: [eskiYol], ekDizinler: [join(veri, 'ekler', 'g1')] });
    await profilYaz(kosular, `r-${saglayici}`, p);
    const okunan = await profilOku(kosular, `r-${saglayici}`);
    expect(okunan?.ekler).toEqual([yeni]);
    const t = tanimKur(okunan!, 'r', 'bak', '');
    const metin = [...t.ekDizinler, ...(t.ekler ?? []), t.prompt].join('\n');
    expect(metin).not.toContain(`${veri}/`);
    expect(metin).toContain(yeni);
    if (saglayici === 'codex') {
      expect(headlessArgumanlari(t)).toContain(yeni);
      expect(resumeArgumanlari({ ...t, resumeSessionId: 'oturum' })).toContain(yeni);
    } else {
      expect(t.ekDizinler).toContain(gorevEkDizini(veri, 'g1'));
    }
  }
});

it('dosyası kalmamış profil ekleri düşer (saklama sonrası)', async () => {
  const kosular = join(veri, 'kosular');
  const p = SabitProfilSemasi.parse({ ...TABAN, ekler: [join(gorevEkDizini(veri, 'g5'), '1-abcdef12.png')] });
  await profilYaz(kosular, 'r1', p);
  const okunan = await profilOku(kosular, 'r1');
  expect(okunan).not.toHaveProperty('ekler');
  expect(tanimKur(okunan!, 'r1', 'bak', '').prompt).not.toContain('Ekli görseller');
});
