import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SONUC_SOZLESMELERI, type Metod } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgyAdaptor } from '../../src/adapters/agy/agyAdaptor.js';
import { ClaudeAdaptor } from '../../src/adapters/claude/claudeAdaptor.js';
import type { ClaudeQuery } from '../../src/adapters/claude/sdk.js';
import { dbAc, type Db } from '../../src/db.js';
import type { Isleyici } from '../../src/ipc/tipler.js';
import { kalkanKancalariKur } from '../../src/kalkan/kancalar.js';
import { raporOnerileri } from '../../src/kalkan/oneri.js';
import { kalkanMetotlariKaydet } from '../../src/kalkan/rpc.js';
import { kalkanServisiKur, type KalkanServisi } from '../../src/kalkan/servis.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { BASLANGIC, SONUC, kosu, sahteSorgu } from '../adapters/claude/yardimci.js';

const git = vi.hoisted(() => ({
  pushOnayiHazirla: vi.fn(), onayliPushYurut: vi.fn(),
  PUSH_ONAY_DEGISTI: 'Kaynak commit veya push hedefi değişti. Yeni onay gerekli.',
}));
const ONAY = { sha: 'a'.repeat(40), ref: 'refs/heads/main', adresOzeti: 'sahte-ozet' };
vi.mock('../../src/git/push.js', () => git);
const runId = 'kosu-1';
const BILDIRIM = { command: 'git push origin main' };
const OZET = { durum: 'tamam', rapor: '', cikisKodu: 0, reddedilenler: [] } as const;
const BLOK = String.fromCharCode(96).repeat(3);
const oneriYaz = (oneri: unknown) => [BLOK + 'ofis-oneri', JSON.stringify(oneri), BLOK].join('\n');

let dizin: string;
let proje: string;
let db: Db;
let yazici: OlayYazici;
let servis: KalkanServisi;
let kayitModu: boolean;
const metotlar = new Map<Metod, Isleyici>();
const baglam = {
  rol: 'ui' as const, runId: null, baglantiNo: 1, olayGonder: () => 'gonderildi' as const,
  kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
};

function cagir(ad: Metod, p: unknown): unknown {
  const isleyici = metotlar.get(ad);
  if (!isleyici) throw new Error('Metot kaydedilmedi');
  const sonuc = isleyici(p, baglam);
  const sema = SONUC_SOZLESMELERI[ad]?.sema;
  if (!sema) throw new Error('Sonuç sözleşmesi yok');
  return sonuc instanceof Promise ? sonuc.then(m => sema.parse(m)) : sema.parse(sonuc);
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ofis-kalkan-'));
  proje = join(dizin, 'proje');
  await mkdir(proje);
  db = dbAc(':memory:');
  cekirdek001.uygula(db);
  db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('gorev-1', 1, 'kullanici', '', '', 'suruyor')");
  db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('adim-1', 'gorev-1', 0, 'calisan-1', '', 'calisiyor')");
  db.run("INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status) VALUES (?, 'adim-1', 1, 'claude', 'hesap-1', ?, 'x', 'calisiyor')",
    runId, proje);
  yazici = new OlayYazici(db);
  kayitModu = false;
  servis = kalkanServisiKur({ db, yazici, kayitModuAcik: () => kayitModu, saat: () => 123 });
  metotlar.clear();
  kalkanMetotlariKaydet({ metotKaydet: (ad, isleyici) => { metotlar.set(ad, isleyici); } }, servis);
  git.pushOnayiHazirla.mockReset().mockResolvedValue({
    kart: {
      uzak: 'origin', dal: 'main', izin: true, commitSayisi: 2, nedenler: [],
      atifli: [], uyarilar: ['Ön denetim uyarısı'],
    },
    onay: ONAY,
  });
  git.onayliPushYurut.mockReset().mockResolvedValue({ ok: true, cikti: 'sahte git sonucu' });
});

afterEach(async () => {
  await servis.kapat();
  yazici.kapat();
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

function kosuyuBitir() {
  db.run("UPDATE run SET status = 'bitti' WHERE id = ?", runId);
}

function kartlar() {
  return db.all<{ id: string; status: string; kind: string; payload_json: string }>('SELECT * FROM proposal ORDER BY rowid');
}

describe('Kalkan kapısı', () => {
  it('kullanıcı allow kuralı altında Coolify okumasını geçirir, yazımı karta bağlar', async () => {
    const t = kosu({ cwd: proje, ekDizinler: [] });
    const k = kalkanKancalariKur(servis);
    await k.once?.(t);
    const calisanYazim = vi.fn();
    const calisanOkuma = vi.fn();
    const isim = 'mcp__coolify__applications';
    const kullaniciAllow = new Set([isim]);
    const sorgu = sahteSorgu();
    const query: ClaudeQuery = ({ options }) => ({
      ...sorgu,
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        expect(options.settings.permissions?.ask).toContain('mcp__coolify__*');
        expect(options.hooks?.PreToolUse[0]?.onFailure).toBe('block');
        for (const [action, calistir] of [['list', calisanOkuma], ['restart', calisanYazim]] as const) {
          const girdi = { action };
          const sec = { signal: new AbortController().signal, toolUseID: action, mcpServer: { name: 'coolify', source: 'user' } };
          const sonuc = await options.hooks?.PreToolUse[0]?.hooks[0]?.({
            tool_name: isim, tool_input: girdi, mcp_server: sec.mcpServer,
          }, action, sec);
          const karar = sonuc?.hookSpecificOutput?.permissionDecision;
          if (karar === 'deny') continue;
          if (karar === 'ask' || options.settings.permissions?.ask.includes('mcp__coolify__*')) {
            if ((await options.canUseTool?.(isim, girdi, sec))?.behavior === 'allow') calistir();
          } else if (kullaniciAllow.has(isim)) calistir();
        }
        yield SONUC;
      },
    });
    const bekleyen = Promise.withResolvers<string>();
    const calisan = new ClaudeAdaptor({ query, kalkan: k.claudeKalkan }).baslat(t, o => {
      if (o.type === 'waiting_permission') bekleyen.resolve(o.reqId);
    });
    const onayId = await bekleyen.promise;
    expect(calisanOkuma).toHaveBeenCalledOnce();
    expect(calisanYazim).not.toHaveBeenCalled();
    expect(db.get('SELECT status, action_type FROM approval WHERE id = ?', onayId)).toMatchObject({
      status: 'bekliyor', action_type: 'mcp.dis',
    });
    expect(db.get("SELECT type FROM event WHERE type = 'onay.bekliyor'")).toBeDefined();
    expect(cagir('onay.coz', { onayId, izin: false })).toEqual({ onayId, durum: 'ret' });
    expect(() => cagir('onay.coz', { onayId, izin: true })).toThrow('Bekleyen onay');
    const sonuc = await calisan.bitti;
    expect(calisanYazim).not.toHaveBeenCalled();
    kosuyuBitir();
    await k.sonra?.(t, sonuc);
    expect(kartlar()).toMatchObject([{ kind: 'bilgi', status: 'acik' }]);
  });

  it('karar hatası ve klasör dışı yazım aracın çalışmasını engeller', async () => {
    const t = kosu({ cwd: proje, ekDizinler: [] });
    await symlink(dizin, join(proje, 'bag'));
    const k = kalkanKancalariKur(servis, () => ({ ekKomutlar: ['regex:['] }));
    await k.once?.(t);
    const calistir = vi.fn();
    const query: ClaudeQuery = ({ options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        const araclar = [
          { ad: 'Bash', girdi: { command: 'echo test' } },
          { ad: 'Write', girdi: { file_path: join(dizin, 'dis.txt') } },
          { ad: 'Write', girdi: { file_path: 'bag/dis.txt' } },
        ];
        for (const { ad, girdi } of araclar) {
          const s = { signal: new AbortController().signal, toolUseID: JSON.stringify(girdi) };
          const hook = await options.hooks?.PreToolUse[0]?.hooks[0]?.({ tool_name: ad, tool_input: girdi }, s.toolUseID, s);
          expect(hook?.hookSpecificOutput?.permissionDecision).toBe('deny');
          const onay = await options.canUseTool?.(ad, girdi, s);
          if (onay?.behavior === 'allow') calistir(ad);
        }
        yield SONUC;
      },
    });
    const bekleyen = vi.fn();
    const sonuc = await new ClaudeAdaptor({ query, kalkan: k.claudeKalkan }).baslat(t, o => {
      if (o.type === 'waiting_permission') bekleyen(o);
    }).bitti;
    expect(calisanSayisi()).toBe(0);
    expect(bekleyen).not.toHaveBeenCalled();
    expect(calistir).not.toHaveBeenCalled();
    kosuyuBitir();
    await k.sonra?.(t, sonuc);
    expect(kartlar()).toHaveLength(1);
  });

  it('çalışan talimatı ve kurum kartı yazımı kartsız reddedilir, rapor ve okuma geçer', async () => {
    const ofis = join(dizin, 'ofis');
    const calisan = join(ofis, 'calisanlar', 'c1');
    const kurum = join(ofis, 'kurumlar', 'k1');
    await mkdir(calisan, { recursive: true });
    await mkdir(kurum, { recursive: true });
    await writeFile(join(calisan, 'CLAUDE.md'), 'talimat');
    await symlink(kurum, join(calisan, 'bag'));
    const t = kosu({ cwd: calisan, ekDizinler: [kurum, proje] });
    const k = kalkanKancalariKur(servis, () => ({}), ofis);
    await k.once?.(t);
    const araclar: [string, Record<string, unknown>, boolean][] = [
      ['Edit', { file_path: 'CLAUDE.md', old_string: 'talimat', new_string: 'x' }, false],
      ['Write', { file_path: join(ofis, 'Calisanlar', 'C1', 'claude.md') }, false],
      ['Bash', { command: 'printf x >> CLAUDE.md' }, false],
      ['Write', { file_path: 'bag/BILGI.md' }, false],
      ['Write', { file_path: join(kurum, 'BILGI.md') }, false],
      ['Write', { file_path: 'rapor.md' }, true],
      ['Read', { file_path: 'CLAUDE.md' }, true],
      ['Write', { file_path: join(proje, 'CLAUDE.md') }, true],
    ];
    const kararlar: boolean[] = [];
    const nedenler = new Set<string | undefined>();
    const query: ClaudeQuery = ({ options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        for (const [ad, girdi] of araclar) {
          const s = { signal: new AbortController().signal, toolUseID: ad + JSON.stringify(girdi) };
          const hook = await options.hooks?.PreToolUse[0]?.hooks[0]?.({ tool_name: ad, tool_input: girdi }, s.toolUseID, s);
          const cikti = hook?.hookSpecificOutput;
          if (cikti?.permissionDecision === 'deny') {
            nedenler.add(cikti.permissionDecisionReason);
            kararlar.push(false);
            continue;
          }
          kararlar.push((await options.canUseTool?.(ad, girdi, s))?.behavior === 'allow');
        }
        yield SONUC;
      },
    });
    const bekleyen = vi.fn();
    await new ClaudeAdaptor({ query, kalkan: k.claudeKalkan }).baslat(t, o => {
      if (o.type === 'waiting_permission') bekleyen(o);
    }).bitti;
    expect(kararlar).toEqual(araclar.map(([, , izin]) => izin));
    expect([...nedenler]).toEqual(['Çalışan talimatı ve kurum kartı salt okunur']);
    expect(bekleyen).not.toHaveBeenCalled();
    expect(calisanSayisi()).toBe(0);
    await expect(readFile(join(calisan, 'CLAUDE.md'), 'utf8')).resolves.toBe('talimat');
  });

  it('kalkan kapalıyken Claude kancası, ask ve öneri üretmez', async () => {
    const t = kosu({ cwd: proje, kalkan: false, ekDizinler: [] });
    const k = kalkanKancalariKur(servis);
    const query = vi.fn<ClaudeQuery>(() => sahteSorgu([BASLANGIC, {
      ...SONUC, result: oneriYaz({ tur: 'git.push', hedef: 'origin main', neden: 'sahte' }),
    }]));
    const sonuc = await new ClaudeAdaptor({ query, kalkan: k.claudeKalkan }).baslat(t, () => undefined).bitti;
    expect(query.mock.calls[0]?.[0].options.hooks).toBeUndefined();
    expect(query.mock.calls[0]?.[0].options.settings.permissions).toBeUndefined();
    kosuyuBitir();
    await k.sonra?.(t, { ...sonuc, reddedilenler: ['git push origin main'] });
    expect(kartlar()).toEqual([]);
  });

  it('agy ask reddi boş raporla bitse de ayrıntılı push önerisi açar', async () => {
    const t = kosu({ cwd: proje, ekDizinler: [] });
    const k = kalkanKancalariKur(servis, () => ({ ekKomutlar: ['sahte komut'] }));
    await k.once?.(t);
    const bin = join(dizin, 'sahte-agy');
    const satirlar = [
      { event: 'step_update', step_update: { step_type: 'tool', state: 'ERROR', step_index: 2, tool_name: 'run_command',
        tool_info: { parameters: { CommandLine: BILDIRIM.command }, error: { message: 'user denied permission' } } } },
      { event: 'result', result: { status: 'SUCCESS', response: '', denied_actions: [{ action: 'command', display_name: 'Bash' }] } },
    ].map(satir => JSON.stringify(satir));
    const kosum = [
      '#!/bin/sh', 'case "$*" in *--settings*) ;; *) exit 4 ;; esac',
      ...satirlar.map(satir => "printf '%s\\n' '" + satir + "'"),
    ].join('\n');
    await writeFile(bin, kosum, { mode: 0o700 });
    const sonuc = await new AgyAdaptor({
      runtime: { binler: { agy: bin } }, askKurallari: k.agyAskKurallari, komutReddi: k.agyKomutReddi,
    }).baslat(t, () => undefined).bitti;
    expect(sonuc).toMatchObject({ durum: 'hata', rapor: '', reddedilenler: expect.arrayContaining(['command:Bash']) });
    kosuyuBitir();
    await k.sonra?.(t, sonuc);
    expect(kartlar()).toMatchObject([{ kind: 'git.push', status: 'acik' }]);
  });

  it.each(['git push', 'git push -u origin main'])('%s kararı aynı kanca isteğine ikinci kart açmaz', async command => {
    const t = kosu({ cwd: proje });
    servis.claudeOnayAc(t, 'claude-ilk', { tur: 'git.push', ozet: command }, command, vi.fn());
    cagir('onay.coz', { onayId: 'claude-ilk', izin: true });
    const ref = 'refs/heads/main';
    await expect(servis.gitKapisi.isle({
      runId, kanca: 'pre-push', uzak: 'origin', url: 'ssh://sahte', commitSayisi: 1, silme: false,
      refler: [{ yerelRef: ref, uzakRef: ref, yerelSha: '1'.repeat(40), uzakSha: '2'.repeat(40) }],
    }, { runId, kapaninca: () => undefined })).resolves.toEqual({ izin: true });
    expect(calisanSayisi()).toBe(1);
  });

  it('belirli push izni farklı kanca refini otomatik açmaz, kesin ret öneri olur', async () => {
    const t = kosu({ cwd: proje });
    const k = kalkanKancalariKur(servis);
    k.claudeKalkan.onayAc?.(t, 'claude-onay', { tur: 'git.push', ozet: BILDIRIM.command },
      { ad: 'Bash', girdi: BILDIRIM }, vi.fn());
    cagir('onay.coz', { onayId: 'claude-onay', izin: true });
    const ref = 'refs/heads/yan-dal';
    const sonuc = servis.gitKapisi.isle({
      runId, kanca: 'pre-push', uzak: 'origin', url: 'ssh://sahte', commitSayisi: 1, silme: false,
      refler: [{ yerelRef: ref, uzakRef: ref, yerelSha: '1'.repeat(40), uzakSha: '2'.repeat(40) }],
    }, { runId, kapaninca: () => undefined });
    const kart = servis.gitKapisi.bekleyenler[0];
    expect(kart).toBeDefined();
    expect(db.get('SELECT status FROM run WHERE id = ?', runId)?.status).toBe('onay_bekliyor');
    cagir('onay.coz', { onayId: kart?.onayId, izin: false });
    await expect(sonuc).resolves.toEqual({ izin: false });
    expect(db.get('SELECT status FROM run WHERE id = ?', runId)?.status).toBe('calisiyor');
    kosuyuBitir();
    await k.sonra?.(t, { ...OZET, reddedilenler: [] });
    expect(git.pushOnayiHazirla).toHaveBeenCalledWith(proje, { uzak: 'origin', dal: 'yan-dal' }, undefined);
  });
});

function calisanSayisi(): number {
  return db.get<{ sayi: number }>('SELECT COUNT(*) AS sayi FROM approval')?.sayi ?? -1;
}

describe('Eylem önerileri', () => {
  it('hedef değişince eski karttan yürütmez ve yeni onay kartı açar', async () => {
    kosuyuBitir();
    await servis.oneriler.ekle(runId, [{ tur: 'git.push', hedef: 'origin main', neden: 'hazır' }]);
    const ilk = kartlar()[0]!;
    git.onayliPushYurut.mockResolvedValueOnce({ ok: false, neden: git.PUSH_ONAY_DEGISTI });
    await expect(cagir('eylem.yurut', { eylemId: ilk.id })).resolves.toMatchObject({ durum: 'hata' });
    expect(kartlar().map(k => k.status)).toEqual(['hata', 'acik']);
  });

  it('rapor ve ret kartını tekilleştirir, onaylı push yalnız bir kez git yürütücüsüne gider', async () => {
    const t = kosu({ cwd: proje, ekDizinler: [] });
    const k = kalkanKancalariKur(servis);
    servis.ret(t, { tur: 'git.push', ozet: BILDIRIM.command }, BILDIRIM.command);
    kosuyuBitir();
    const rapor = oneriYaz({ tur: 'git.push', hedef: 'origin main', neden: 'hazır' });
    await k.sonra?.(t, { ...OZET, rapor, reddedilenler: [] });
    expect(kartlar()).toHaveLength(1);
    const kart = kartlar()[0]!;
    expect(JSON.parse(kart.payload_json)).toMatchObject({ push: { izin: true, uyarilar: ['Ön denetim uyarısı'] } });
    expect(git.onayliPushYurut).not.toHaveBeenCalled();
    kayitModu = true;
    expect(() => cagir('eylem.yurut', { eylemId: kart.id })).toThrow('kayıt modunda');
    kayitModu = false;
    const sonucu = cagir('eylem.yurut', { eylemId: kart.id });
    expect(() => cagir('eylem.yurut', { eylemId: kart.id })).toThrow('daha önce');
    await expect(sonucu).resolves.toMatchObject({ durum: 'yurutuldu', cikti: 'sahte git sonucu' });
    expect(git.onayliPushYurut).toHaveBeenCalledExactlyOnceWith(await realpath(proje),
      { uzak: 'origin', dal: 'main' }, { onay: ONAY });
    expect(kartlar()[0]?.status).toBe('yurutuldu');
  });

  it('bileşik yerel komut yürütme onayına kadar çalışmaz ve red sonrası kapalıdır', async () => {
    kosuyuBitir();
    const komut = 'printf ofis > sonuc.txt && cat sonuc.txt';
    const rapor = [
      oneriYaz({ tur: 'komut', komut, neden: 'yerel deneme' }),
      oneriYaz({ tur: 'komut', komut: 'printf reddedildi > ret.txt', neden: 'ret denemesi' }),
    ].join('\n');
    const k = kalkanKancalariKur(servis);
    await k.sonra?.(kosu({ cwd: proje }), { ...OZET, rapor, reddedilenler: [] });
    const [bir, iki] = kartlar();
    expect(JSON.parse(bir!.payload_json)).toMatchObject({ bilesik: true, oneri: { komut } });
    await expect(readFile(join(proje, 'sonuc.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(cagir('eylem.reddet', { eylemId: iki!.id })).toMatchObject({ durum: 'reddedildi' });
    expect(() => cagir('eylem.yurut', { eylemId: iki!.id })).toThrow('daha önce');
    await expect(cagir('eylem.yurut', { eylemId: bir!.id })).resolves.toMatchObject({ durum: 'yurutuldu', cikti: 'ofis\n' });
    await expect(readFile(join(proje, 'sonuc.txt'), 'utf8')).resolves.toBe('ofis');
  });

  it('bilinmeyen tür, bozuk JSON ve komut üzerinden doğrudan push yürütülmez', async () => {
    const rapor = [
      BLOK + 'ofis-oneri\n{bozuk}\n' + BLOK,
      oneriYaz({ tur: 'bilinmeyen', neden: 'deneme' }),
      oneriYaz({ tur: 'komut', komut: 'git status && git -C . push origin main', neden: 'deneme' }),
      oneriYaz({ tur: 'komut', komut: 'touch ../dis', neden: 'deneme' }),
    ].join('\n');
    expect(raporOnerileri(rapor)).toHaveLength(2);
    kosuyuBitir();
    await servis.oneriler.ekle(runId, raporOnerileri(rapor));
    expect(kartlar()).toMatchObject([{ kind: 'bilgi' }]);
    expect(git.onayliPushYurut).not.toHaveBeenCalled();
    expect(() => cagir('eylem.yurut', { eylemId: 'x', cwd: '/diger' })).toThrow('parametreleri');
  });
});
