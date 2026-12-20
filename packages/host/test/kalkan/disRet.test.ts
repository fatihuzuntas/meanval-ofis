// W9a madde 1-2: agy/Codex'in reddettiği dış eylem (push, deploy, yayın) koşuyu `hata` yapmaz, karta döner;
// Codex host-commit raporu başlıkla çelişmez.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KosuSonucu, KosuTanimi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import {
  disEylemReddi, disRetler, disRetOnerisi, pushHedefiCoz, retKomutu, yalnizDisEylemReddi,
} from '../../src/kalkan/disRet.js';
import { kalkanServisiKur, type KalkanServisi } from '../../src/kalkan/servis.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { disRetDuzelt, disRetKanitiIsle } from '../../src/orkestrasyon/kosu.js';
import { raporBolumu, type RaporBolumu } from '../../src/orkestrasyon/rapor.js';

const git = vi.hoisted(() => ({
  pushOnayiHazirla: vi.fn(), onayliPushYurut: vi.fn(),
  PUSH_ONAY_DEGISTI: 'Kaynak commit veya push hedefi değişti. Yeni onay gerekli.',
}));
vi.mock('../../src/git/push.js', () => git);

let dizin: string;
let proje: string;
let db: Db;
let yazici: OlayYazici;
let servis: KalkanServisi;

const tanim = (ek: Partial<KosuTanimi> = {}): KosuTanimi => ({
  runId: 'kosu-1', calisanId: 'c', hesapId: 'h', cwd: proje, ekDizinler: [], model: 'm', erisim: 'tam', kalkan: false,
  prompt: '', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 }, ...ek,
});
const sonuc = (reddedilenler: string[], durum: KosuSonucu['durum'] = 'hata'): KosuSonucu =>
  ({ durum, rapor: 'tamam', cikisKodu: 0, reddedilenler, ...(durum === 'hata' ? { hata: 'İzin reddedildi' } : {}) });

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ofis-disret-'));
  proje = join(dizin, 'proje');
  await mkdir(proje);
  db = dbAc(':memory:');
  cekirdek001.uygula(db);
  db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('gorev-1', 1, 'kullanici', '', '', 'suruyor')");
  db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('adim-1', 'gorev-1', 0, 'c', '', 'calisiyor')");
  db.run("INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status) VALUES ('kosu-1', 'adim-1', 1, 'agy', 'h', ?, 'x', 'calisiyor')", proje);
  yazici = new OlayYazici(db);
  servis = kalkanServisiKur({ db, yazici, saat: () => 5 });
  git.pushOnayiHazirla.mockReset().mockResolvedValue({
    kart: { uzak: 'origin', dal: 'main', izin: true, commitSayisi: 1, nedenler: [], atifli: [], uyarilar: [] },
    onay: { sha: 'a'.repeat(40), ref: 'refs/heads/main', adresOzeti: 'x' },
  });
});

afterEach(async () => {
  await servis.kapat();
  yazici.kapat();
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('dış eylem reddi sınıflaması', () => {
  it('agy önekini atar; push/deploy/yayın kartlı, okuma ve klasör dışı yazım değil', () => {
    expect(retKomutu('run_command:git push origin main')).toBe('git push origin main');
    expect(disEylemReddi('run_command:git push origin main', '/p')?.tur).toBe('git.push');
    expect(disEylemReddi('npm publish', '/p')?.tur).toBe('yayin');
    expect(disEylemReddi('vercel --prod', '/p')?.tur).toBe('deploy');
    expect(disEylemReddi('read_file:/p/a.ts', '/p')).toBeUndefined();
    expect(disEylemReddi('rm -rf /etc', '/p')).toBeUndefined();
    expect(disEylemReddi('ssh sunucu', '/p')).toBeUndefined();
    expect(yalnizDisEylemReddi(['run_command:git push origin main', 'npm publish'], '/p')).toBe(true);
    expect(yalnizDisEylemReddi(['run_command:git push', 'read_file:/x'], '/p')).toBe(false);
    expect(yalnizDisEylemReddi([], '/p')).toBe(false);
    expect(disRetler(['run_command:git push origin main', 'git push origin main'], '/p')).toHaveLength(1);
  });

  it('hedefsiz `git push` yerel dal + izlenen uzaktan çözülür; zorlamalı push çözülmez', async () => {
    execFileSync('git', ['init', '-q', '-b', 'ozellik', proje]);
    expect(await pushHedefiCoz('git push', proje)).toBe('origin ozellik');
    expect(await pushHedefiCoz('git push -u yedek', proje)).toBe('yedek ozellik');
    expect(await pushHedefiCoz('git push origin main', proje)).toBe('origin main');
    expect(await pushHedefiCoz('git push --force origin main', proje)).toBeUndefined();
    expect(await pushHedefiCoz('git push origin main; rm -rf x', proje)).toBeUndefined();
    const d = disEylemReddi('git push --force origin main', proje);
    expect(d && await disRetOnerisi(d, proje)).toMatchObject({ tur: 'bilgi' });
  });
});

describe('koşu sonucu ve kart', () => {
  it('agy yalnız dış eylem reddettiyse koşu tamam sayılır; başka ret ya da Claude ise dokunulmaz', () => {
    const k = { tamamlandi: true, bagimsizHata: false };
    expect(disRetDuzelt('agy', proje, sonuc(['run_command:git push origin main']), k)).toMatchObject({ durum: 'tamam' });
    expect(disRetDuzelt('agy', proje, sonuc(['run_command:git push origin main']), k).hata).toBeUndefined();
    expect(disRetDuzelt('codex', proje, sonuc(['npm publish']), k).durum).toBe('tamam');
    expect(disRetDuzelt('agy', proje, sonuc(['run_command:git push origin main', 'write_file:/etc/x']), k).durum).toBe('hata');
    expect(disRetDuzelt('claude', proje, sonuc(['git push origin main']), k).durum).toBe('hata');
    expect(disRetDuzelt('agy', proje, sonuc([]), k).durum).toBe('hata');
  });

  it('D9 kosu.ts:111: retle birlikte bağımsız hata ya da bitmemiş iş başarıya çevrilmez', () => {
    const kanit = { tamamlandi: false, bagimsizHata: false };
    const olay = (o: object) => o as Parameters<typeof disRetKanitiIsle>[1];
    // Codex push reddedildi, sonra bağlantı koptu: done yok, `ag` hatası var.
    disRetKanitiIsle(kanit, olay({ type: 'error', mesaj: 'stream disconnected', kurtarilabilir: true, kod: 'ag' }));
    expect(disRetDuzelt('codex', proje, sonuc(['git push origin main']), kanit).durum).toBe('hata');
    expect(disRetDuzelt('codex', proje, sonuc(['git push origin main']), { tamamlandi: true, bagimsizHata: true }).durum).toBe('hata');
    expect(disRetDuzelt('codex', proje, sonuc(['git push origin main']), { tamamlandi: false, bagimsizHata: false }).durum).toBe('hata');
    // agy yalnız ret: izin_reddedildi + done → tamam.
    const yalniz = { tamamlandi: false, bagimsizHata: false };
    disRetKanitiIsle(yalniz, olay({ type: 'error', mesaj: 'x', kurtarilabilir: true, kod: 'izin_reddedildi' }));
    disRetKanitiIsle(yalniz, olay({ type: 'done', rapor: '' }));
    expect(yalniz).toEqual({ tamamlandi: true, bagimsizHata: false });
    expect(disRetDuzelt('agy', proje, sonuc(['run_command:git push origin main']), yalniz).durum).toBe('tamam');
    // Kodsuz hata bağımsız sayılır (fail-closed).
    disRetKanitiIsle(yalniz, olay({ type: 'error', mesaj: 'x', kurtarilabilir: false }));
    expect(yalniz.bagimsizHata).toBe(true);
  });

  it('gerçek agy deny/ask kodları (izin_deny, izin_ask) retle eşlik eder, koşu hata bitmez', () => {
    const olay = (o: object) => o as Parameters<typeof disRetKanitiIsle>[1];
    for (const kod of ['izin_deny', 'izin_ask', 'izin_ret']) {
      const k = { tamamlandi: false, bagimsizHata: false };
      disRetKanitiIsle(k, olay({ type: 'error', mesaj: 'İzin reddedildi', kurtarilabilir: kod !== 'izin_deny', kod }));
      disRetKanitiIsle(k, olay({ type: 'done', rapor: '' }));
      expect(k).toEqual({ tamamlandi: true, bagimsizHata: false });
      expect(disRetDuzelt('agy', proje, sonuc(['run_command:git push origin main']), k).durum).toBe('tamam');
    }
  });

  it('kalkan kapalı agy koşusunda reddedilen push `proposal` kartına döner (host git kapısı)', async () => {
    db.run("UPDATE run SET status = 'bitti' WHERE id = 'kosu-1'");
    await servis.kosuBitti(tanim(), sonuc(['run_command:git push origin main'], 'tamam'));
    const kartlar = db.all<{ kind: string; status: string; payload_json: string }>('SELECT kind, status, payload_json FROM proposal');
    expect(kartlar).toHaveLength(1);
    expect(kartlar[0]).toMatchObject({ kind: 'git.push', status: 'acik' });
    expect(JSON.parse(kartlar[0]?.payload_json ?? '{}')).toMatchObject({ oneri: { tur: 'git.push', hedef: 'origin main' }, push: { izin: true } });
    expect(git.pushOnayiHazirla).toHaveBeenCalledTimes(1);
  });

  it('Claude koşusunda ve iptalde kart açılmaz', async () => {
    db.run("UPDATE run SET provider = 'claude' WHERE id = 'kosu-1'");
    await servis.kosuBitti(tanim(), sonuc(['git push origin main'], 'tamam'));
    db.run("UPDATE run SET provider = 'agy' WHERE id = 'kosu-1'");
    await servis.kosuBitti(tanim(), sonuc(['git push origin main'], 'iptal'));
    expect(db.all('SELECT 1 FROM proposal')).toHaveLength(0);
  });
});

describe('rapor: host commit sonucu başta', () => {
  const bolum = (ek: Partial<RaporBolumu>): string => raporBolumu({
    gorevId: 'g', runId: 'r', deneme: 1, calisanId: 'c', projeId: null, saglayici: 'codex', hesapId: 'h', model: 'm',
    neden: 'tamam', baslangic: 0, bitis: 1000, tokIn: null, tokOut: null, tokCache: null, maliyet: null,
    reddedilenler: [], hata: null, metin: 'Değişiklik yapıldı.', ...ek,
  });

  it('host commit satırı başlığın hemen altında; rapordaki commit başarısızlığı açıklanır', () => {
    const metin = bolum({ yerelKayit: true, metin: 'Sandbox nedeniyle commit atılamadı.' });
    const satirlar = metin.split('\n');
    expect(satirlar[2]).toBe('**Yerel commit (host): kaydedildi**');
    expect(metin).toContain('sağlayıcının kendi denemesine aittir');
    expect(bolum({ yerelKayit: false })).toContain('**Yerel commit (host): atılmadı');
    expect(bolum({ yerelKayit: true })).not.toContain('kendi denemesine');
    expect(bolum({})).not.toContain('Yerel commit');
  });

  it('uyarı satırı yazılır', () => {
    expect(bolum({ uyari: '1 eylem onay bekliyor' })).toContain('- Uyarı: 1 eylem onay bekliyor');
  });
});
