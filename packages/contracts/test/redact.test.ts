import { describe, expect, it } from 'vitest';
import { kayitliSirlar, redact, redactDerin, sirKaydet } from '../src/redact.js';

const hostToken = 'a0b1c2d3'.repeat(8);
const commit = '1a2b3c4d'.repeat(5);
const pem = [
  '-----BEGIN PRIVATE KEY-----',
  'c2FodGUgYW5haHRhcg==',
  'c2FodGUgc2F0xLFy',
  '-----END PRIVATE KEY-----',
].join('\n');

describe('redact', () => {
  it.each([
    ['anthropic', 'sk-ant-' + 'a1B_'.repeat(9), 'sk-ant-kisa'],
    ['openai', 'sk-proj-' + 'b9C_'.repeat(9), 'ask-proj-' + 'b9C_'.repeat(9)],
    ['github', 'ghp_' + 'aB3'.repeat(12), 'ghp_' + 'aB3'.repeat(11)],
    ['github', 'gho_' + 'bC4'.repeat(12), 'ghx_' + 'bC4'.repeat(12)],
    ['github', 'github_pat_' + 'cD4_'.repeat(10), 'github_pat_etiket'],
    ['aws', 'AKIA' + '5C'.repeat(8), 'PAKIA' + '5C'.repeat(8)],
    ['google', 'AIza' + 'a0Bc_'.repeat(7), 'AIza' + 'a0Bc_'.repeat(6)],
    ['slack', 'xoxb-' + '78-abc'.repeat(3), 'xox-yetersiz'],
    ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.dGVzdA', 'eyJbaslik.eyJveri'],
    ['jwt', 'eyJhbGciOiJkaXIifQ..aXZkZW5lbWU.dmVyaQ.ZXRpa2V0', 'ornek.test.yerel'],
    ['telegram', '123456:' + 'aB9_-'.repeat(6), '12345:' + 'aB9_-'.repeat(6)],
    ['host.token', hostToken, hostToken.slice(0, 31)],
    ['hex', commit, 'b'.repeat(31)],
    ['pem', pem, '-----BEGIN PRIVATE KEY-----\n-----END PUBLIC KEY-----'],
  ])('%s sırrını gizler ve yakın örneği korur', (tur, sir, benzeri) => {
    expect(redact('Sol (' + sir + ') sağ')).toBe('Sol ([GİZLİ:' + tur + ']) sağ');
    expect(redact(benzeri)).toBe(benzeri);
  });

  it.each([
    ['Bearer ZZZ987_CBA==', 'Bearer [GİZLİ:bearer]', 'Bearer of good news'],
    ['Authorization: Basic aWQ6cHc=', 'Authorization: [GİZLİ:authorization]', 'Authorization: \nsonraki satır'],
    ['https://user:pass@ornek.test/yol', 'https://[GİZLİ:url]@ornek.test/yol', 'https://ornek.test/user@ornek'],
    ['https://user:p@ss@ornek.test', 'https://[GİZLİ:url]@ornek.test', 'https://ornek.test/p@ss'],
    ['postgresql://user:p%40ss@localhost/ofis', 'postgresql://[GİZLİ:url]@localhost/ofis', 'postgresql://localhost/ofis'],
    ['KEY=minik', 'KEY=[GİZLİ:ortam]', 'KEYS=ayarlar'],
    ['OPENAI_API_KEY = "iki kelime"', 'OPENAI_API_KEY = [GİZLİ:ortam]', 'API_KEY_HINT=ayarlar'],
    ['TOKEN=abc123', 'TOKEN=[GİZLİ:ortam]', 'TOKEN_COUNT=100'],
    ["SECRET='iki kelime'", 'SECRET=[GİZLİ:ortam]', 'SECRETARY=ofis'],
    ['DB_PASSWORD="satır 1\nsatır 2"', 'DB_PASSWORD=[GİZLİ:ortam]', 'PASSWORD_POLICY=guclu'],
  ])('%s bağlamında yalnız değer alanını gizler', (girdi, beklenen, benzeri) => {
    expect(redact(girdi)).toBe(beklenen);
    expect(redact(benzeri)).toBe(benzeri);
  });

  it('Telegram Bot API adresinde bot kimliğini ve jetonunu gizler', () => {
    const girdi = 'İstek başarısız: https://api.telegram.org/bot123456789:AAH1234567890abcdefghijklmnopqr/sendMessage';
    expect(redact(girdi)).toBe('İstek başarısız: https://api.telegram.org/bot[GİZLİ:telegram]/sendMessage');
  });

  it('Telegram bot yolu kısa kimlik bilgisini de gizler', () => {
    const girdi = 'https://api.telegram.org/bot123:abc/getMe';
    expect(redact(girdi)).toBe('https://api.telegram.org/bot[GİZLİ:telegram]/getMe');
  });

  it.each([
    ['PGPASSWORD=', ''],
    ['DB_PASS=', ''],
    ['APIKEY=', ''],
    ['COOLIFY_TOKEN_RO=', ''],
    ['mysql --password=', ''],
    ['curl --token=', ''],
    ['apiKey=', ''],
    ['password: ', ''],
    ['DB_PASSWORD=', ',özel;!@{} daha'],
    ['pRefIx_PwD_SuFfIx=', ''],
    ['DB_CREDENTIAL_CACHE=', ''],
    ['WEB_SESSION_ID=', ''],
    ['USER_PASSWD=', ''],
  ])('%s ile başlayan gizli değeri satır sonuna dek gizler', (onEk, sonEk) => {
    expect(redact(onEk + 'x' + sonEk + '\r\nsonraki=acik'))
      .toBe(onEk + '[GİZLİ:ortam]\r\nsonraki=acik');
  });

  it.each([
    ['password', 'x', 'ortam', ''],
    ['COOLIFY_ACCESS_TOKEN', '3|sahte', 'ortam', ' '],
    ['dbPassword', 'a,b; <etiket> "tırnak" \\ yol', 'ortam', ' '],
    ['Authorization', 'Basic dXNlcjpwYXNz', 'authorization', ''],
  ])('JSON içindeki %s değerini kapanış tırnağına dek gizler', (anahtar, deger, tur, bosluk) => {
    const onEk = `{"${anahtar}":${bosluk}`;
    const sonEk = ',"durum":"açık"}';
    const sonuc = redact(onEk + JSON.stringify(deger) + sonEk);
    expect(sonuc).toBe(onEk + `"[GİZLİ:${tur}]"` + sonEk);
    expect(JSON.parse(sonuc)).toEqual({ [anahtar]: `[GİZLİ:${tur}]`, durum: 'açık' });
  });

  it.each(['ghu_', 'ghs_', 'ghr_'])('%s önekli GitHub jetonunu gizler', onEk => {
    expect(redact('Sol (' + onEk + 'aB3'.repeat(12) + ') sağ')).toBe('Sol ([GİZLİ:github]) sağ');
  });

  it.each([
    ['stripe', 'sk_live_' + 'aB3'.repeat(8)],
    ['stripe', 'sk_test_' + 'aB3'.repeat(8)],
    ['npm', 'npm_' + 'aB3'.repeat(12)],
    ['gitlab', 'glpat-' + 'aBc_3-'.repeat(4)],
    ['sanctum', '12|' + 'aB3'.repeat(8)],
    ['google.oauth', 'ya29.' + 'aBc_3-'.repeat(6)],
    ['google.oauth', 'GOCSPX-' + 'aBc_3-'.repeat(4)],
  ])('%s biçimindeki bağımsız sırrı gizler', (tur, sir) => {
    expect(redact('Sol (' + sir + ') sağ')).toBe(`Sol ([GİZLİ:${tur}]) sağ`);
  });

  it.each(['xoxa-', 'xoxb-', 'xoxp-', 'xoxr-', 'xoxs-'])('%s önekli Slack jetonunu gizler', onEk => {
    expect(redact(onEk + '78-abc'.repeat(3))).toBe('[GİZLİ:slack]');
  });

  it.each([
    ['Bearer 12|' + 'aB3'.repeat(8), 'Bearer [GİZLİ:bearer]'],
    ['Bearer 12|abc', 'Bearer [GİZLİ:bearer]'],
    ['Basic dXNlcjpwYXNz', 'Basic [GİZLİ:basic]'],
    ['curl -u kullanici:parola https://ornek.test', 'curl -u [GİZLİ:curl] https://ornek.test'],
    ['curl -u u:p --next -u v:q', 'curl -u [GİZLİ:curl] --next -u [GİZLİ:curl]'],
    ['curl -s --user "kullanici:parola, özel" https://ornek.test', 'curl -s --user [GİZLİ:curl] https://ornek.test'],
    ['Cookie: SID=x; tema=acik', 'Cookie: [GİZLİ:ortam]'],
    ['Set-Cookie: SID=x, y; Secure', 'Set-Cookie: [GİZLİ:ortam]'],
    ['X-API-Key: x,y', 'X-API-Key: [GİZLİ:ortam]'],
  ])('%s içindeki kimlik bilgisini bütünüyle gizler', (girdi, beklenen) => {
    expect(redact(girdi)).toBe(beklenen);
  });

  it.each([
    'KEYBOARD_LAYOUT=tr',
    'keyboardLayout: tr',
    'monkey=1',
    'curl https://ornek.test -u kullanici',
    '12|abc',
    'ya29.ornek',
    'GOCSPX-etiket',
    'xoxz-' + '78-abc'.repeat(3),
  ])('sır olmayan %s değerini korur', girdi => {
    expect(redact(girdi)).toBe(girdi);
  });

  it('-----END olmadan kesilmiş özel anahtar gövdesini sona kadar gizler', () => {
    const kesik = pem.split('\n').slice(0, 3).join('\n');
    expect(redact('önce\n' + kesik)).toBe('önce\n[GİZLİ:pem]');
    expect(redact('x\n-----BEGIN OPENSSH PRIVATE KEY-----\r\nb3BlbnNzaC1rZXktdjEAAAA')).toBe('x\n[GİZLİ:pem]');
    expect(redact(JSON.stringify('-----BEGIN RSA PRIVATE KEY-----\nTUlJRXBBSUJBQUtDQVFFQQ'))).toBe('"[GİZLİ:pem]');
    expect(redact('-----BEGIN PRIVATE KEY-----\n-----END PUBLIC KEY-----')).toBe('-----BEGIN PRIVATE KEY-----\n-----END PUBLIC KEY-----');
    expect(redact('önce\n' + pem + '\nsonra')).toBe('önce\n[GİZLİ:pem]\nsonra');
  });

  it('PEM bloğunu CRLF ve JSON kaçış biçiminde tek parça gizler', () => {
    expect(redact('önce\n' + pem.replaceAll('\n', '\r\n') + '\nsonra')).toBe('önce\n[GİZLİ:pem]\nsonra');
    expect(redact(JSON.stringify(pem))).toBe('"[GİZLİ:pem]"');
  });

  it('kayıtlı sırları en uzun eşleşmeyle, JSON ve URL biçimlerinde gizler', () => {
    const kisa = 'sahte!?X';
    const uzun = kisa + 'Ö/"\nson';
    sirKaydet(kisa);
    expect(redact(uzun)).toBe('[GİZLİ:kayitli]Ö/"\nson');
    sirKaydet(uzun);
    sirKaydet('1234567');

    expect(kayitliSirlar.has(uzun)).toBe(true);
    expect(kayitliSirlar.has('1234567')).toBe(false);
    expect(redact('önce ' + uzun + ' sonra')).toBe('önce [GİZLİ:kayitli] sonra');
    expect(redact(JSON.stringify(uzun))).toBe('"[GİZLİ:kayitli]"');
    expect(redact(encodeURIComponent(uzun))).toBe('[GİZLİ:kayitli]');
    expect(redact(encodeURIComponent(uzun).replace(/%[\dA-F]{2}/g, parca => parca.toLowerCase())))
      .toBe('[GİZLİ:kayitli]');
    expect(redact('sahteX1234567')).toBe('sahteX1234567');
  });

  it('örtüşen desen ve kayıtlı sır parçalarını birlikte gizler', () => {
    const sir = 'ozel-ek=' + hostToken.slice(0, 10);
    expect(redact('önce ' + sir + hostToken.slice(10) + ' sonra', { kayitliSirlar: [sir] }))
      .toBe('önce [GİZLİ:kayitli] sonra');
    expect(redact('sonra ' + sir)).toBe('sonra ' + sir);
  });

  it('tipli git commit alanında SHA gösterir, serbest metinde ve başlıkta gizler', () => {
    expect(redact(commit, { gitCommitSha: true })).toBe(commit);
    expect(redact('commit=' + commit, { gitCommitSha: true })).toBe('commit=[GİZLİ:hex]');
    expect(redact('Authorization: Bearer ' + commit)).toBe('Authorization: [GİZLİ:authorization]');
    expect(redact(commit, { gitCommitSha: true, kayitliSirlar: [commit] })).toBe('[GİZLİ:kayitli]');
  });

  it('1 MiB log metnini 50 ms altında tarar', () => {
    const boyut = 1024 * 1024;
    const satir = '2026-11-22 13:01:00 ofis.durum kurum=ornek istek=7788 durum=hazir\n';
    const ek = ' ' + hostToken + '\nPGPASSWORD=kısa,özel';
    const metin = satir.repeat(Math.ceil(boyut / satir.length)).slice(0, boyut - Buffer.byteLength(ek)) + ek;
    expect(Buffer.byteLength(metin)).toBe(boyut);
    // Duvar saati değil iş parçacığı CPU süresi: paralel `pnpm test` yükünde (yük ort. ~70) duvar
    // saati 3-6 kat şişiyordu, CPU süresi boşta ölçümle aynı kaldı. Isınma + en iyi koşu (GC payı).
    const cpuMs = (): number => {
      const k = process.threadCpuUsage();
      return (k.user + k.system) / 1000;
    };
    const olc = (girdi: string, beklenenSon: string): number => {
      redact(girdi);
      let enIyi = Infinity;
      for (let i = 0; i < 9; i++) {
        const bas = cpuMs();
        const sonuc = redact(girdi);
        enIyi = Math.min(enIyi, cpuMs() - bas);
        expect(sonuc.endsWith(beklenenSon)).toBe(true);
      }
      return enIyi;
    };
    const tam = olc(metin, '[GİZLİ:host.token]\nPGPASSWORD=[GİZLİ:ortam]');
    expect(tam).toBeLessThan(50);
    // Doğrusallık (göreli, yükten bağımsız): 4× girdi ~4× sürer; geri izleme patlaması (≥16×) yakalanır.
    const ceyrek = olc(metin.slice(metin.length - boyut / 4), 'PGPASSWORD=[GİZLİ:ortam]');
    expect(tam / Math.max(ceyrek, 0.5)).toBeLessThan(10);
  });
});

describe('redactDerin', () => {
  it('iç içe ve dizi alanlarında sırları maskeleyip kaynak nesneyi korur', () => {
    const veri = {
      girdi: ['Bearer ZZZ987_CBA==', { password: 'x', Token: 1729, APIKey: ['kısa'], secret: { a: 3 } }],
      tokenCount: 3,
      etiket: null,
    };
    expect(redactDerin(veri)).toEqual({
      girdi: ['Bearer [GİZLİ:bearer]', {
        password: '[GİZLİ:alan]', Token: '[GİZLİ:alan]', APIKey: '[GİZLİ:alan]', secret: '[GİZLİ:alan]',
      }],
      tokenCount: 3,
      etiket: null,
    });
    expect(veri.girdi[0]).toBe('Bearer ZZZ987_CBA==');
  });

  it('dinamik anahtarı gizler ve __proto__ alanını veride tutar', () => {
    const veri = { ['__proto__']: { token: 'sır' }, [hostToken]: 3 };
    const sonuc = redactDerin(veri);
    expect(sonuc).toEqual({ ['__proto__']: { token: '[GİZLİ:alan]' }, '[GİZLİ:host.token]': 3 });
    expect(Object.getPrototypeOf(sonuc)).toBe(Object.prototype);
  });

  it.each([
    'accessToken', 'access_token', 'refreshToken', 'refresh_token', 'client_secret', 'bot_token',
    'dbPassword', 'passwd', 'dbPwd', 'apiKeyRo', 'authData', 'setCookie', 'dbCredentials',
  ])('iç içe %s alanını değer örüntüsüne bakmadan gizler', anahtar => {
    expect(redactDerin({ yanit: [{ [anahtar]: 'x', acik: 'kalır' }] }))
      .toEqual({ yanit: [{ [anahtar]: '[GİZLİ:alan]', acik: 'kalır' }] });
  });

  it('yaygın sır olmayan anahtarları korur', () => {
    const veri = { keyboard: 1, keyboardLayout: 'tr', KEYBOARD_LAYOUT: 'tr', monkey: 1, tokenCount: 3 };
    expect(redactDerin(veri)).toEqual(veri);
  });

  // Canlı tur bulgu 2: simdi.durum `kurumKullanimi[].tokenGirdi/tokenCikti` sayıları "[GİZLİ:alan]" oluyordu.
  it('token sayacı olan sayısal alanları korur; sır taşıyan token alanlarını gizler', () => {
    const sayaclar = {
      kurumKullanimi: [{ kurumId: 'k1', tokenGirdi: 1200, tokenCikti: 345, maliyetUsd: 0.12 }],
      tokenSayisi: 7, tokenGirdileri: 3, input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2,
      totalTokens: 16, outputTokens: 4, maxOutputTokens: 8192, budgetTokens: 1024, yazilanToken: 9,
      onceToken: 703, sonraToken: 764,
    };
    expect(redactDerin(sayaclar)).toEqual(sayaclar);
    // Canlı tur 3 YB1: SUM(null) sayacı null döner; null sır taşımaz, maskelenmez.
    const bosSayaclar = { kurumKullanimi: [{ kurumId: 'k1', tokenGirdi: null, tokenCikti: null, maliyetUsd: null }], input_tokens: null };
    expect(redactDerin(bosSayaclar)).toEqual(bosSayaclar);
    expect(redactDerin({
      token: 'abc', apiToken: 'x', accessToken: 'y', access_token: 'z', tokenGirdi: 'metin-sir', onceToken: 'sir',
      Token: 1729, accessTokenGirdi: 12, botToken: 123456789, refresh_token: 42,
    })).toEqual({
      token: '[GİZLİ:alan]', apiToken: '[GİZLİ:alan]', accessToken: '[GİZLİ:alan]', access_token: '[GİZLİ:alan]',
      tokenGirdi: '[GİZLİ:alan]', onceToken: '[GİZLİ:alan]', Token: '[GİZLİ:alan]', accessTokenGirdi: '[GİZLİ:alan]', botToken: '[GİZLİ:alan]',
      refresh_token: '[GİZLİ:alan]',
    });
  });

  it('olay oturum kimliğini korurken oturum sırlarını gizler', () => {
    expect(redactDerin({ type: 'started', sessionId: 'sess-550e8400', sessionToken: 'gizli' }))
      .toEqual({ type: 'started', sessionId: 'sess-550e8400', sessionToken: '[GİZLİ:alan]' });
  });

  it('döngüsel nesneyi dolaşır ve opak jetonu gizler', () => {
    const veri: { accessToken: string; dongu?: unknown } = { accessToken: 'x' };
    veri.dongu = veri;
    const sonuc = redactDerin(veri);
    expect(sonuc).toMatchObject({ accessToken: '[GİZLİ:alan]' });
    expect(sonuc).toHaveProperty('dongu', sonuc);
    expect(veri.accessToken).toBe('x');
  });

  it('tek kullanımlık sır listesini tüm nesne için bir kez okur', () => {
    function* sirlar() {
      yield 'sahte-ek-001';
    }
    expect(redactDerin({ bir: 'sahte-ek-001', iki: ['sahte-ek-001'] }, { kayitliSirlar: sirlar() }))
      .toEqual({ bir: '[GİZLİ:kayitli]', iki: ['[GİZLİ:kayitli]'] });
  });

  it('sözleşme alanı `key` ve düz metin kelimeleri (passed, keyboard) maskelenmez; gerçek sırlar maskelenir', () => {
    const taslak = { odemePlani: [{ key: 'pesin' }, { key: 'teslim' }], keys: ['a'], sortKey: 1 };
    expect(redactDerin(taslak)).toEqual(taslak);
    expect(redact('{"key":"pesin","token":"abc123"}')).toBe('{"key":"pesin","token":"[GİZLİ:ortam]"}');
    expect(redact('Tests passed: 12, failed: 0')).toBe('Tests passed: 12, failed: 0');
    expect(redact('author: ali, bypass: 1')).toBe('author: ali, bypass: 1');
    expect(redactDerin({ apiKey: 'x', private_key: 'x', 'x-api-key': 'x', ssh_key: 'x' }))
      .toEqual({ apiKey: '[GİZLİ:alan]', private_key: '[GİZLİ:alan]', 'x-api-key': '[GİZLİ:alan]', ssh_key: '[GİZLİ:alan]' });
    expect(redact('KEY=minik')).toBe('KEY=[GİZLİ:ortam]');
  });

  it('32 hex karakterli protokol kimlikleri (sessionId, runId) korunur; başka alanda ve 64 hex gizli kalır', () => {
    const kimlik = '0123456789abcdef0123456789abcdef';
    expect(redactDerin({ sessionId: kimlik, run_id: kimlik, thread_id: kimlik }))
      .toEqual({ sessionId: kimlik, run_id: kimlik, thread_id: kimlik });
    expect(redactDerin({ baska: kimlik, sessionId: hostToken }))
      .toEqual({ baska: '[GİZLİ:hex]', sessionId: '[GİZLİ:host.token]' });
    // Kayıtlı sır ve bilinen sır biçimleri kimlik alanında da gizlenir.
    expect(redactDerin({ runId: 'sk-ant-' + 'a1B_'.repeat(9) })).toEqual({ runId: '[GİZLİ:anthropic]' });
    expect(redactDerin({ sessionId: kimlik }, { kayitliSirlar: [kimlik] })).toEqual({ sessionId: '[GİZLİ:kayitli]' });
  });

  it('tipli git SHA alanında 40 hex korunur; başka alanda, 64 hex ve sır biçimlerinde gizlenir', () => {
    expect(redactDerin({ atifli: [{ sha: commit }], yerelSha: commit, uzakSha: commit }))
      .toEqual({ atifli: [{ sha: commit }], yerelSha: commit, uzakSha: commit });
    expect(redactDerin({ not: commit, sha: hostToken, baslik: 'sha ' + commit }))
      .toEqual({ not: '[GİZLİ:hex]', sha: '[GİZLİ:host.token]', baslik: 'sha [GİZLİ:hex]' });
    expect(redactDerin({ sha: 'ghp_' + 'aB3'.repeat(12) })).toEqual({ sha: '[GİZLİ:github]' });
    expect(redactDerin({ sha: commit }, { kayitliSirlar: [commit] })).toEqual({ sha: '[GİZLİ:kayitli]' });
  });
});
