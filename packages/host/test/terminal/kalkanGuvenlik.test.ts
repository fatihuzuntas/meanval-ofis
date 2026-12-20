// Terminal kalkanı: Ofis veri dizini koruması, Bash çağrı dizini, atıf yasağı (astra 1, 7, 8) ve Bash dışı kabuk araçları (guvenlik-1).
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { KancaKalkanSorParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TERMINAL_KOK_DISI_SERBEST, TERMINAL_SORUSUZ, TerminalKalkani } from '../../src/terminal/kalkan.js';
import { yollariBelirle } from '../../src/yollar.js';

// Bu dosya onaylı davranışı sınar; kullanıcının sorusuz kipi (TERMINAL_SORUSUZ) ayrı testte.
beforeEach(() => { TERMINAL_SORUSUZ.acik = false; });
afterEach(() => { TERMINAL_SORUSUZ.acik = true; });

const OFIS_VERISI = 'Ofis veri dizini (kimlik, veritabanları, kasa, koşu dosyaları) terminalden erişilemez.';
const ATIF_RET = 'Commit, etiket, PR, issue ve sürüm metni AI atfı içeremez.';
const GECERSIZ = { karar: 'reddet', gerekce: 'Araç girdisi Ofis kalkanında doğrulanamadı' };
const TANINMAYAN = { karar: 'sor', gerekce: 'Tanınmayan araç kabuk komutu taşıyor; onay gerekiyor' };
const KAPSAM_DISI = { karar: 'sor', gerekce: 'Çalışma klasörü dışında yazma veya silme; onay gerekiyor.' };
const IZIN = { karar: 'izin' };

let kok: string;
let proje: string;
let veri: string;
let termId: string;
let kalkan: TerminalKalkani;

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-kalkan-')));
  proje = join(kok, 'proje');
  veri = join(kok, 'veri');
  termId = randomUUID();
  await mkdir(join(proje, 'a', 'b'), { recursive: true });
  await mkdir(join(veri, 'kosular', termId, 'ekler'), { recursive: true });
  await mkdir(join(kok, 'dis'));
  for (const dosya of ['host.token', 'ofis.db', 'kisisel.db', join('kosular', termId, 'ekler', 'g.png')]) {
    await writeFile(join(veri, dosya), '');
  }
  kalkan = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis'), veriDizini: veri, termId });
});

afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
});

function sor(aracAdi: string, olgular: Omit<KancaKalkanSorParams['olgular'], 'kategori'>, k = kalkan) {
  const kategori = aracAdi === 'Bash' ? 'kabuk' : aracAdi === 'Grep' ? 'arama' : 'dosya';
  return k.kararVer({ sessionId: randomUUID(), aracAdi, olgular: { kategori, ...olgular } });
}

const bash = (komut: string, cwd: string | null = proje) => sor('Bash', { komut, ...(cwd === null ? {} : { cwd }) });

describe('Ofis veri dizini', () => {
  it('dosya araçlarında kimlik, veritabanı ve koşu dosyalarını gerçek yol ve bağ üzerinden reddeder', async () => {
    await symlink(join(veri, 'host.token'), join(proje, 'bag'));
    const reddet = { karar: 'reddet', gerekce: OFIS_VERISI };
    expect(sor('Read', { yollar: [join(veri, 'host.token')] })).toEqual(reddet);
    expect(sor('Read', { yollar: [join(veri, 'ofis.db-wal')] })).toEqual(reddet);
    expect(sor('Write', { yollar: [join(veri, 'kosular', 'yeni', 'ayar.json')] })).toEqual(reddet);
    expect(sor('Grep', { yollar: [veri] })).toEqual(reddet);
    expect(sor('Read', { yollar: [join(proje, 'bag')] })).toEqual(reddet);
    expect(sor('Read', { yollar: [join(proje, 'a', 'kod.ts')] })).toEqual(IZIN);
  });

  it('ekler veri dizini dışında (<veri>-ekler): her araç açar; veri dizini içindeki eski konum korunur', async () => {
    const ek = join(`${veri}-ekler`, termId, 'g.png');
    await mkdir(join(`${veri}-ekler`, termId), { recursive: true });
    await writeFile(ek, '');
    expect(sor('Read', { yollar: [ek] })).toEqual(IZIN);
    expect(sor('Edit', { yollar: [ek] })).toEqual(IZIN);
    expect(sor('Read', { yollar: [join(`${veri}-ekler`, randomUUID(), 'g.png')] })).toEqual(IZIN);
    expect(bash(`cat '${ek}'`)).toEqual(IZIN);
    expect(bash(`node '${ek}'`)).toEqual(IZIN);
    expect(sor('Read', { yollar: [join(veri, 'kosular', termId, 'ekler', 'g.png')] }))
      .toMatchObject({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(bash(`cat '${join(veri, 'kosular', termId, 'ekler', 'g.png')}'`)).toMatchObject({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(sor('Read', { yollar: [join(veri, 'kosular', termId, 'ayar.json')] })).toMatchObject({ karar: 'reddet' });
    expect(bash(`cp '${ek}' a/ && cat '${veri}/host.token'`)).toMatchObject({ karar: 'reddet', gerekce: OFIS_VERISI });
  });

  it('kabukta yolu metin olarak, göreli bağla, soket değişkeniyle ve çağrı dizini olarak yakalar', async () => {
    await symlink(veri, join(proje, 'a', 'v'));
    const reddet = { karar: 'reddet', gerekce: OFIS_VERISI };
    expect(bash(`cat "${veri}/host.token"`)).toEqual(reddet);
    expect(bash(`cp ${veri.replaceAll('/', '\\/')}/ofis.db /tmp/x`)).toEqual(reddet);
    expect(bash('sqlite3 v/ofis.db .dump', join(proje, 'a'))).toEqual(reddet);
    expect(bash('nc -U "$OFIS_SOCK"')).toEqual(reddet);
    expect(bash('ls', veri)).toEqual(reddet);
    expect(bash('ls a/b')).toEqual(IZIN);
  });

  it('bağlı veri yolunda eski ek konumu ve kimlik korunur; benzer adlı kardeş dizini engellemez', async () => {
    const bagli = join(kok, 'bagli-veri');
    await symlink(veri, bagli);
    const k = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis'), veriDizini: bagli, termId });
    expect(sor('Read', { yollar: [join(bagli, 'kosular', termId, 'ekler', 'g.png')] }, k)).toMatchObject({ karar: 'reddet' });
    expect(sor('Read', { yollar: [join(bagli, 'host.token')] }, k)).toMatchObject({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(sor('Read', { yollar: [join(veri, 'host.token')] }, k)).toMatchObject({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(sor('Bash', { komut: `ls ${veri}-yedek/x`, cwd: proje }, k)).toEqual(IZIN);
  });

  it('veri dizini verilmese de varsayılan üretim ve geliştirme dizinlerini metin ve yol olarak korur', () => {
    const varsayilan = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis') });
    const uretim = yollariBelirle().veri;
    const gelistirme = yollariBelirle({ gelistirme: true }).veri;
    expect(sor('Read', { yollar: [join(uretim, 'host.token')] }, varsayilan)).toMatchObject({ karar: 'reddet' });
    expect(sor('Read', { yollar: [join(gelistirme, 'ofis.db')] }, varsayilan)).toMatchObject({ karar: 'reddet' });
    const kuyruk = relative(homedir(), uretim).replaceAll(' ', '\\ ');
    expect(sor('Bash', { komut: `cat ~/${kuyruk}/host.token`, cwd: proje }, varsayilan))
      .toMatchObject({ karar: 'reddet', gerekce: OFIS_VERISI });
  });
});

describe('Kök dışı serbest (30 Kas)', () => {
  it('kök dışı yazma, ~ ve glob yolu, dış çağrı dizini sorusuz; dar küme, veri dizini ve kasa korunur', () => {
    expect(sor('Write', { yollar: [join(kok, 'dis', 'x.txt')] })).toEqual(IZIN);
    expect(bash('cp a.pdf ~/Downloads/a.pdf')).toEqual(IZIN);
    expect(bash('rm -f onizleme/*', join(kok, 'dis'))).toEqual(IZIN);
    expect(bash('ls', join(kok, 'dis'))).toEqual(IZIN);
    expect(bash('git push origin main', join(kok, 'dis'))).toEqual(IZIN);
    // Göreli yol dış çağrı dizinine göre çözülür; veri dizini yine ret.
    expect(bash('cat host.token', veri)).toMatchObject({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(bash('stripe charges create --output /tmp/x', join(kok, 'dis')))
      .toEqual({ karar: 'sor', gerekce: 'Bu eylem ödeme veya para hareketi içerebilir.' });
    expect(bash('touch /tmp/x && dropdb canli')).toMatchObject({ karar: 'sor' });
    expect(bash('ls', null)).toEqual({ karar: 'sor', gerekce: 'Komutun çalışma klasörü bildirilmedi; onay gerekiyor.' });
    expect(sor('Write', { yollar: [join(veri, 'x.txt')] })).toMatchObject({ karar: 'reddet' });
  });
});

describe('Sorusuz kip (30 Kas, kullanıcı: her şey)', () => {
  beforeEach(() => { TERMINAL_SORUSUZ.acik = true; });

  it('ödeme, canlı DB, kalıcı silme ve MCP silme sorusuz; veri dizini, kasa, atıf korunur; tanınmayan kabuk aracı ve cwd’siz komut sorusuz', () => {
    expect(bash('stripe charges create --amount 100')).toEqual(IZIN);
    expect(bash('prisma migrate deploy')).toEqual(IZIN);
    expect(bash('touch /tmp/x && dropdb canli')).toEqual(IZIN);
    const mcp = (aracAdi: string, mcpSunucu: string) =>
      kalkan.kararVer({ sessionId: randomUUID(), aracAdi, olgular: { kategori: 'mcp', mcpSunucu } });
    expect(mcp('mcp__coolify-ofis__delete_application', 'coolify-ofis')).toEqual(IZIN);
    expect(mcp('mcp__supabase__execute_sql', 'supabase')).toEqual(IZIN);
    expect(bash(`cat ${veri}/host.token`)).toEqual({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(bash('security find-generic-password -s ofis.x -w')).toMatchObject({ karar: 'reddet' });
    expect(bash('git commit -m "x\n\nCo-Authored-By: Claude <noreply@anthropic.com>"')).toEqual({ karar: 'reddet', gerekce: ATIF_RET });
    expect(sor('PowerShell', { komut: 'ls' })).toEqual(IZIN);
    expect(bash('ls', null)).toEqual(IZIN);
  });

  it('Ofis kartı sorusuz kipte yazılır, kapalıyken ret', async () => {
    const ofis = join(kok, 'ofis');
    await mkdir(join(ofis, 'calisanlar', 'c'), { recursive: true });
    const k = new TerminalKalkani({ cwd: ofis, ofisKoku: ofis, veriDizini: veri, termId });
    expect(sor('Edit', { yollar: ['calisanlar/c/claude.md'] }, k)).toEqual(IZIN);
    TERMINAL_SORUSUZ.acik = false;
    expect(sor('Edit', { yollar: ['calisanlar/c/claude.md'] }, k)).toMatchObject({ karar: 'reddet' });
  });
});

describe('Bash çağrı dizini (kök dışı serbest kapalıyken)', () => {
  beforeEach(() => { TERMINAL_KOK_DISI_SERBEST.acik = false; });
  afterEach(() => { TERMINAL_KOK_DISI_SERBEST.acik = true; });

  it('göreli yolu bildirilen cwd’ye göre çözer: alt dizindeki dışarı bağa yazma onay ister', async () => {
    await symlink(join(kok, 'dis'), join(proje, 'a', 'cikis'));
    expect(bash('touch cikis/x.txt', join(proje, 'a'))).toEqual(KAPSAM_DISI);
    expect(bash('touch ../x.txt', join(proje, 'a', 'b'))).toEqual(IZIN);
    expect(bash('touch ../../../x.txt', join(proje, 'a', 'b'))).toEqual(KAPSAM_DISI);
  });

  it('cwd yoksa, izinli kök dışındaysa ya da bulunamıyorsa izin yerine onay ister', () => {
    expect(bash('ls', null)).toEqual({ karar: 'sor', gerekce: 'Komutun çalışma klasörü bildirilmedi; onay gerekiyor.' });
    const dis = { karar: 'sor', gerekce: 'Komut çalışma klasörü dışındaki bir dizinde çalışıyor; onay gerekiyor.' };
    expect(bash('ls', join(kok, 'dis'))).toEqual(dis);
    expect(bash('ls', join(proje, 'yok'))).toEqual(dis);
    // Push terminalde sorusuz; dışarıdaki çağrı dizini yine onay ister.
    expect(bash('git push origin main', join(kok, 'dis'))).toEqual(dis);
  });
});

describe('Atıf yasağı', () => {
  it('commit, etiket ve PR metnindeki Claude/Anthropic atfını onayla geçilemez biçimde reddeder', () => {
    const reddet = { karar: 'reddet', gerekce: ATIF_RET };
    expect(bash('git commit -m "Düzelt\n\nCo-Authored-By: Claude <noreply@anthropic.com>"')).toEqual(reddet);
    expect(bash(`git -C ${proje} commit -F - <<'EOF'\nx\n\nCo-authored-by: Claude Opus\nEOF`)).toEqual(reddet);
    expect(bash('git tag -a v1 -m "Generated with [Claude Code]"')).toEqual(reddet);
    expect(bash('gh pr create --title t --body "🤖 Generated with [Claude Code](https://claude.com/claude-code)"')).toEqual(reddet);
    expect(bash('git add . && git commit -m "x" --trailer "Co-Authored-By: Claude <noreply@anthropic.com>"')).toEqual(reddet);
  });

  it('atıf aramasını ve atıfsız commit’i engellemez', () => {
    expect(bash('git log --grep "Co-Authored-By: Claude"')).toEqual(IZIN);
    expect(bash('git commit -m "Kalkan: atıf denetimi"')).toEqual(IZIN);
  });
});

describe('Bash dışı kabuk araçları (guvenlik-1)', () => {
  const kabuk = (aracAdi: string, komut: string, cwd = proje) =>
    kalkan.kararVer({ sessionId: randomUUID(), aracAdi, olgular: { kategori: 'kabuk', komut, cwd } });

  it('Monitor veri dizini ve atıf yasağına tabidir, sıradan komutta Bash ile aynı kararı alır', () => {
    const varsayilan = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis') });
    const kuyruk = relative(homedir(), yollariBelirle({ ortam: {} }).veri).replaceAll(' ', '\\ ');
    expect(varsayilan.kararVer({
      sessionId: randomUUID(), aracAdi: 'Monitor', olgular: { kategori: 'kabuk', komut: `cat ~/${kuyruk}/host.token`, cwd: proje },
    })).toEqual({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(kabuk('Monitor', `tail -f ${veri}/ofis.db`)).toEqual({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(kabuk('Monitor', 'git commit -m "x\\n\\nCo-Authored-By: Claude"')).toEqual({ karar: 'reddet', gerekce: ATIF_RET });
    for (const komut of ['git push origin main', 'ls a/b', 'touch ../../x']) {
      expect(kabuk('Monitor', komut)).toEqual(bash(komut));
    }
  });

  it('tanınmayan kabuk aracı ve komutlu MCP en az onay ister; ret korunur', () => {
    expect(kabuk('PowerShell', 'ls a/b')).toEqual(TANINMAYAN);
    expect(kabuk('PowerShell', `cat ${veri}/host.token`)).toEqual({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(kabuk('PowerShell', 'git push origin main')).toEqual(TANINMAYAN);
    expect(kabuk('PowerShell', 'dropdb canli')).toMatchObject({ karar: 'sor', gerekce: 'Bu eylem dış ortamda kalıcı silme yapabilir.' });
    const mcp = (komut: string) => kalkan.kararVer({
      sessionId: randomUUID(), aracAdi: 'mcp__uzak__calistir', olgular: { kategori: 'mcp', mcpSunucu: 'uzak', komut },
    });
    expect(mcp('ls')).toEqual(TANINMAYAN);
    expect(mcp(`cat ${veri}/host.token`)).toEqual({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(mcp('gh pr create --body "Generated with Claude Code"')).toEqual({ karar: 'reddet', gerekce: ATIF_RET });
  });

  it('kabuk aracı kabuk kategorisi dışında, komutsuz ya da NUL’lu gelirse geçersizdir', () => {
    expect(kalkan.kararVer({ sessionId: randomUUID(), aracAdi: 'Monitor', olgular: { kategori: 'diger' } })).toEqual(GECERSIZ);
    expect(kalkan.kararVer({ sessionId: randomUUID(), aracAdi: 'Bash', olgular: { kategori: 'diger', komut: 'ls' } })).toEqual(GECERSIZ);
    expect(kabuk('Monitor', '  ')).toEqual(GECERSIZ);
    expect(kabuk('Yeni', 'ls\0x')).toEqual(GECERSIZ);
  });
});

describe('Terminal dar kümesi', () => {
  it('push, deploy, uzak kabuk ve dış MCP sorusuz; ödeme, canlı DB ve kalıcı silme sorar; veri ve kasa reddedilir', () => {
    for (const komut of ['git push origin main', 'coolify deploy uuid abc', 'ssh sunucu uptime', 'gh release create v1']) {
      expect(bash(komut)).toEqual(IZIN);
    }
    expect(sor('mcp__coolify__deploy', {})).toEqual(IZIN);
    // MCP ile canlı SQL ve silme aracı dar kümeye düşer; okuma/yazma geri kalanı sorusuz.
    const mcp = (aracAdi: string, mcpSunucu: string) =>
      kalkan.kararVer({ sessionId: randomUUID(), aracAdi, olgular: { kategori: 'mcp', mcpSunucu } });
    expect(mcp('mcp__supabase__execute_sql', 'supabase')).toEqual({ karar: 'sor', gerekce: 'Bu eylem canlı veritabanını etkileyebilir.' });
    expect(mcp('mcp__supabase__apply_migration', 'supabase')).toMatchObject({ karar: 'sor' });
    expect(mcp('mcp__supabase__delete_branch', 'supabase')).toEqual({ karar: 'sor', gerekce: 'Bu eylem dış ortamda kalıcı silme yapabilir.' });
    expect(mcp('mcp__supabase__create_branch', 'supabase')).toEqual(IZIN);
    expect(bash('stripe charges create --amount 100')).toEqual({ karar: 'sor', gerekce: 'Bu eylem ödeme veya para hareketi içerebilir.' });
    expect(bash('prisma migrate deploy')).toEqual({ karar: 'sor', gerekce: 'Bu eylem canlı veritabanını etkileyebilir.' });
    expect(bash('dropdb canli')).toMatchObject({ karar: 'sor' });
    // İlk parça dar küme dışında olsa da sonraki ödeme parçası kaçmaz.
    expect(bash('git push && stripe charges create')).toEqual({ karar: 'sor', gerekce: 'Bu eylem ödeme veya para hareketi içerebilir.' });
    expect(bash(`cat ${veri}/host.token`)).toEqual({ karar: 'reddet', gerekce: OFIS_VERISI });
    expect(bash('security find-generic-password -s ofis.x -w')).toEqual({
      karar: 'reddet', gerekce: 'Kişisel kasa ve Ofis anahtar zinciri öğeleri korumalıdır.',
    });
    expect(sor('Write', { yollar: [join(kok, 'dis', 'x.txt')] })).toEqual(IZIN);
  });
});
