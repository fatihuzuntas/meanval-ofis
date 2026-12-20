// Claude çalışan kısıtları koşu profiline sabitlenir; devam koşusu canlı YAML'a düşmez.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { sabitCalisanAyari } from '../../src/adapters/claude/profil.js';
import { PROFIL_DOSYASI, SabitProfilSemasi, configHash, profilOku, profilYaz, tanimKur } from '../../src/orkestrasyon/profil.js';

const TABAN = {
  surum: 1, calisanId: 'yazar', projeId: null, kurumId: null, saglayici: 'claude', hesapId: 'h', model: 'sonnet',
  erisim: 'tam', kalkan: false, cwd: '/x', ekDizinler: [], tavan: { maxTurns: 5, zamanAsimiDk: 10 }, configOzeti: null,
  yetenekProfili: {
    tasiyici: { kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false },
    yetenek: null,
  },
};

it('effort yoksa eski profilin özeti korunur, effort seçimi özete yansır', () => {
  const eski = SabitProfilSemasi.parse(TABAN);
  expect(eski).not.toHaveProperty('effort');
  expect(configHash({ ...eski, effort: undefined })).toBe(configHash(eski));
  expect(configHash({ ...eski, effort: 'xhigh' })).not.toBe(configHash(eski));
});

it('profildeki claude kısıtı koşu tanımına sabitlenir; eski profilde sabit kısıt yok', () => {
  const p = SabitProfilSemasi.parse({ ...TABAN, claude: { ayarlar: 'yalin', kapaliMcp: ['coolify'] } });
  expect(sabitCalisanAyari(tanimKur(p, 'r1', 'p', '', 'oturum'))).toEqual({ ayarlar: 'yalin', kapaliMcp: ['coolify'] });
  const eski = SabitProfilSemasi.parse(TABAN);
  expect(sabitCalisanAyari(tanimKur(eski, 'r2', 'p', ''))).toBeUndefined();
  expect(SabitProfilSemasi.safeParse({ ...TABAN, claude: { ayarlar: 'tam' } }).success).toBe(false);
});

it('proje Coolify paneli profile sabitlenir; devam aynı paneli alır, profil.json sır taşımaz', async () => {
  const p = SabitProfilSemasi.parse({ ...TABAN, projeId: 'site', claude: { coolifyPanel: 'ark' } });
  expect(sabitCalisanAyari(tanimKur(p, 'r3', 'p', ''))).toEqual({ coolifyPanel: 'ark', coolifyProje: 'site' });
  expect(sabitCalisanAyari(tanimKur(p, 'r3', 'devam', '', 'oturum'))).toEqual({ coolifyPanel: 'ark', coolifyProje: 'site' });
  // Projesiz profilde panel sabitlenmez (güncel bağ denetlenemez).
  const projesiz = SabitProfilSemasi.parse({ ...TABAN, claude: { coolifyPanel: 'ark' } });
  expect(sabitCalisanAyari(tanimKur(projesiz, 'r4', 'p', ''))).toEqual({});
  expect(SabitProfilSemasi.safeParse({ ...TABAN, claude: { coolifyPanel: '' } }).success).toBe(false);
  expect(SabitProfilSemasi.safeParse({ ...TABAN, claude: { coolifyPanel: 'ark', token: 'x' } }).success).toBe(false);
  const dizin = await mkdtemp(join(tmpdir(), 'profil-coolify-'));
  try {
    await profilYaz(dizin, 'r3', p);
    const yazilan = await readFile(join(dizin, 'r3', PROFIL_DOSYASI), 'utf8');
    expect(yazilan).toContain('"coolifyPanel": "ark"');
    expect(yazilan).not.toMatch(/COOLIFY_|ofis\.coolify\./);
    expect((await profilOku(dizin, 'r3'))?.claude).toEqual({ coolifyPanel: 'ark' });
  } finally {
    await rm(dizin, { recursive: true, force: true });
  }
});

it('görselli görevde devam komutu tek satır kalır; sıradan yanıt ve ilk koşu görsel listesini taşır', () => {
  const p = SabitProfilSemasi.parse({ ...TABAN, ekler: ['/ekler/g1/a.png'] });
  const komut = tanimKur(p, 'r5', '/compact', '', 'oturum');
  expect(komut.prompt).toBe('/compact');
  expect(komut.ekler).toEqual(['/ekler/g1/a.png']);
  expect(tanimKur(p, 'r6', 'Kullanıcı yanıt verdi: x', '', 'oturum').prompt).toContain('Ekli görseller');
  expect(tanimKur(p, 'r7', '/compact', '').prompt).toContain('Ekli görseller');
});
