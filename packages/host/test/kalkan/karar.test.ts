import { describe, expect, it } from 'vitest';
import {
  agyAskKurallari, mcpTamDenetlenir, type DisEylemTuru,
} from '../../src/kalkan/desenler.js';
import { degerlendir, type AracCagrisi } from '../../src/kalkan/karar.js';
import { askKuraliDogrula, oturumAyarlariOlustur } from '../../src/adapters/agy/ayarlar.js';
import { kosu } from '../adapters/claude/yardimci.js';

const KOMUTLAR: [string, DisEylemTuru | undefined][] = [
  ['git push', 'git.push'], ['git push origin main', 'git.push'], ['git push -f origin main', 'git.push'],
  ['git push origin --delete eski', 'git.push'], ['git -C /proje push origin main', 'git.push'],
  ['/usr/bin/git -c protocol.version=2 push', 'git.push'], ['git push origin :refs/heads/eski', 'git.push'],
  ['env LANG=C git push --all', 'git.push'], ['git status && git push origin main', 'git.push'],
  ['git status; git push', 'git.push'], ['git status | git push', 'git.push'], ['sh -c "git push origin main"', 'git.push'],
  ['git status', undefined], ['git pull origin main', undefined], ['git commit -m "git push"', undefined],
  ['printf "git push"', undefined], ['grep "ssh" README.md', undefined], ['git remote -v', undefined],
  ['npx vercel --prod', 'deploy'], ['vercel --yes --prod', 'deploy'],
  ['pnpm dlx vercel deploy --prod', 'deploy'], ['flyctl deploy', 'deploy'],
  ['psql "$DATABASE_URL" -c "delete from ornek"', 'db.canli'],
  ['timeout 60 git push', 'git.push'], ['nice -n 5 git push', 'git.push'], ['xargs -n 1 git push', 'git.push'],
  ['bunx vercel --prod', 'deploy'], ['pnpm exec vercel --prod', 'deploy'],
  ['git status 2>/dev/null', undefined], ['echo x >> /dev/stdout', undefined], ['echo x >| /dev/stderr', undefined],
  ['rm /dev/null', 'silme.kalici'], ['echo x >/dev/null/../dosya', 'silme.kalici'],
  ['vercel --prod', 'deploy'], ['vercel deploy --prod', 'deploy'], ['netlify deploy --prod', 'deploy'],
  ['netlify deploy -p', 'deploy'], ['pnpm run deploy-prod', 'deploy'], ['npm run deploy:uretim', 'deploy'],
  ['docker push registry/uygulama', 'deploy'], ['docker image push registry/uygulama', 'deploy'],
  ['docker compose push', 'deploy'], ['kubectl apply -f deploy.yml', 'deploy'],
  ['kubectl rollout restart deployment/web', 'deploy'], ['fly deploy', 'deploy'], ['firebase deploy', 'deploy'],
  ['coolify restart uygulama', 'deploy'], ['coolify stop uygulama', 'deploy'],
  ['docker image ls', undefined], ['vercel ls', undefined], ['pnpm run build', undefined],
  ['npm publish --tag next', 'yayin'], ['pnpm publish', 'yayin'], ['yarn npm publish', 'yayin'],
  ['gh release create v1', 'yayin'], ['gh release upload v1 paket', 'yayin'], ['gh pr merge 42', 'yayin'],
  ['gh release list', undefined], ['gh pr view 42', undefined], ['wrangler pages deploy dist', 'yayin'],
  ['ssh sunucu', 'uzak.kabuk'], ['/usr/bin/scp dosya sunucu:/opt', 'uzak.kabuk'],
  ['rsync -av dist/ sunucu:/var/www', 'uzak.kabuk'], ['sftp sunucu', 'uzak.kabuk'],
  ['sendmail a@example.test', 'mesaj'], ['mail -s selam a@example.test', 'mesaj'],
  ['telegram send --chat 10', 'mesaj'], ['twilio api:core:messages:create', 'mesaj'],
  ['curl https://api.telegram.org/bot1/sendMessage', 'mesaj'],
  ['curl --data a=b https://hooks.slack.com/services/test', 'mesaj'],
  ['curl https://api.telegram.org/bot1/getMe', undefined],
  ['stripe charges create', 'odeme'], ['stripe refunds create', 'odeme'],
  ['stripe payment_intents confirm', 'odeme'], ['stripe charges list', undefined],
  ['curl -XPOST https://api.stripe.com/v1/charges', 'odeme'],
  ['curl -X GET https://api.stripe.com/v1/charges', undefined],
  ['prisma migrate deploy', 'db.canli'], ['pnpm exec prisma migrate deploy', 'db.canli'],
  ['npx prisma migrate deploy', 'db.canli'], ['npx drizzle-kit push', 'db.canli'],
  ['pnpm run db:push', 'db.canli'], ['supabase db push', 'db.canli'],
  ['psql -h db.example.test -c "SELECT 1"', 'db.canli'], ['mysql --host=db.example.test', 'db.canli'],
  ['psql postgresql://db.example.test/db', 'db.canli'], ['psql -h localhost', undefined],
  ['mysql --host=127.0.0.1', undefined], ['PGHOST=db.example.test psql', 'db.canli'], ['prisma migrate status', undefined],
  ['curl -X PATCH https://stub.supabase.co/rest/v1/test', 'db.canli'],
  ['curl -X GET https://stub.supabase.co/rest/v1/test', undefined],
  ['rm -rf /dis', 'silme.kalici'], ['rm -rf ../dis', 'silme.kalici'],
  ['rm -rf "alt klasor"', undefined], ['rm -f /proje-2/dosya', 'silme.kalici'],
  ['rm /calisan/dosya', undefined], ['rm -rf "$KOK/dosya"', 'silme.kalici'],
  ['gh repo delete uzak/depo', 'silme.kalici'], ['aws s3 rb s3://test', 'silme.kalici'],
  ['dropdb canli', 'silme.kalici'], ['unlink /proje/../../dis', 'silme.kalici'],
  ['tee ../dis', 'silme.kalici'], ['cp /dis/dosya ./yerel', undefined],
  ['mv ./yerel /dis/dosya', 'silme.kalici'], ['echo x >> /dis/dosya', 'silme.kalici'],
  ['echo x > yerel.txt', undefined], ['curl -o /dis/dosya https://sahte.test', 'silme.kalici'],
  ['wget -O../dis https://sahte.test', 'silme.kalici'], ['dd if=yerel of=../dis', 'silme.kalici'], ['cat /dis/dosya', undefined],
];

describe('Saf kalkan kararı', () => {
  it.each(KOMUTLAR)('%s → %s', (command, beklenen) => {
    const arac = { ad: 'Bash', girdi: { command } };
    expect(degerlendir(arac, kosu())?.tur).toBe(beklenen);
    expect(degerlendir(arac, kosu({ kalkan: false }))).toBeUndefined();
  });

  const MCP: [string, Record<string, unknown>, string | undefined, DisEylemTuru | undefined][] = [
    ['mcp__coolify__applications', { action: 'list' }, 'user', undefined],
    ['mcp__coolify__applications', { action: 'restart' }, 'user', 'mcp.dis'],
    ['mcp__coolify-selvi__applications', { action: 'stop' }, undefined, 'mcp.dis'],
    ['mcp__coolify-atlas__get_application', {}, 'project', undefined],
    ['mcp__coolify__deployment', { action: 'get', method: 'DELETE' }, 'user', 'silme.kalici'],
    ['mcp__coolify-ofis__application', { action: 'delete', uuid: 'u1' }, 'sdk', 'silme.kalici'],
    ['mcp__coolify-ofis__stop_all_apps', {}, 'sdk', 'mcp.dis'],
    ['mcp__coolify__request', { method: 'GET', endpoint: '/api/v1/deploy?uuid=sahte' }, 'user', 'mcp.dis'],
    ['mcp__supabase__apply_migration', {}, undefined, 'mcp.dis'],
    ['mcp__supabase__execute_sql', { query: 'SELECT id FROM test;' }, 'user', undefined],
    ['mcp__supabase__execute_sql', { query: 'SELECT 1; DROP TABLE test' }, 'user', 'mcp.dis'],
    ['mcp__gmail__send_email', {}, 'claudeai', 'mesaj'],
    ['mcp__gmail__search_email', {}, 'claudeai', undefined],
    ['mcp__drive__update_file', {}, 'claudeai', 'mcp.dis'],
    ['mcp__stripe__create_refund', {}, 'claudeai', 'odeme'],
    ['mcp__blender__create_mesh', {}, 'sdk', undefined],
    ['mcp__harici__create', {}, undefined, 'mcp.dis'],
  ];
  it.each(MCP)('%s aracı, argüman %j, kaynak %s → %s', (ad, girdi, source, beklenen) => {
    const arac: AracCagrisi = { ad, girdi, ...(source ? { mcpServer: { name: ad.split('__')[1]!, source } } : {}) };
    expect(degerlendir(arac, kosu())?.tur).toBe(beklenen);
    expect(degerlendir(arac, kosu({ kalkan: false }))).toBeUndefined();
  });

  it('dosya araçlarında yalnız izinli kökler yazılabilir', () => {
    const arac = (ad: string, file_path: string) => ({ ad, girdi: { file_path } });
    expect(degerlendir(arac('Write', '/dis'), kosu())).toMatchObject({ tur: 'silme.kalici', izinVerilemez: true });
    expect(degerlendir(arac('Edit', '/calisan/alt'), kosu())).toBeUndefined();
    expect(degerlendir(arac('Read', '/dis'), kosu())).toBeUndefined();
    expect(degerlendir({ ...arac('Write', '/proje/alt'), blockedPath: '/dis' }, kosu())?.izinVerilemez).toBe(true);
  });

  it('onaylı YAML ekleme, çıkarma ve dış MCP eşleşmelerini uygular', () => {
    const ayar = { ekKomutlar: ['regex:^ozel dis-islem', 'acikla alarm'], cikar: ['git push'], disMcp: ['kurum'] };
    expect(degerlendir({ ad: 'Bash', girdi: { command: 'git push' } }, kosu(), ayar)).toBeUndefined();
    for (const command of ['ozel dis-islem --param', 'acikla alarm hedef']) {
      expect(degerlendir({ ad: 'Bash', girdi: { command } }, kosu(), ayar)?.tur).toBe('mcp.dis');
    }
    expect(degerlendir({ ad: 'mcp__kurum__actions', girdi: {}, mcpServer: { name: 'kurum', source: 'sdk' } },
      kosu(), ayar)?.tur).toBe('mcp.dis');
    expect(() => degerlendir({ ad: 'Bash', girdi: { command: 'echo test' } }, kosu(), { ekKomutlar: ['regex:['] })).toThrow();
    const kurallar = agyAskKurallari(ayar).map(askKuraliDogrula);
    expect(kurallar).toContain('command(regex:^ozel dis-islem)');
    expect(kurallar).toContain('command(ssh)');
    expect(kurallar).toContain('mcp(kurum/*)');
    expect(kurallar.some(k => /^mcp\([^/]+\/[^*]/.test(k))).toBe(false);
    expect(kurallar).not.toContain('command(git push)');
    expect(oturumAyarlariOlustur({ kalkan: false, temelAskKurallari: kurallar })).toBeNull();
  });

  it('Coolify kartı eylemi ve hedefi gösterir; muafiyet kuralı adaptörle aynı', () => {
    const arac: AracCagrisi = { ad: 'mcp__coolify-ofis__application', girdi: { action: 'delete', uuid: 'abc-123' },
      mcpServer: { name: 'coolify-ofis', source: 'sdk' } };
    expect(degerlendir(arac, kosu())).toEqual({
      tur: 'silme.kalici', ozet: 'mcp__coolify-ofis__application · delete · uuid=abc-123',
    });
    const toplu = degerlendir({ ad: 'mcp__coolify-ofis__bulk_env_update', girdi: { key: 'API_URL', app_uuids: ['a', 'b'] } }, kosu());
    expect(toplu?.ozet).toBe('mcp__coolify-ofis__bulk_env_update · app_uuids=a,b key=API_URL');
    expect(mcpTamDenetlenir({}, 'coolify-ofis')).toBe(true);
    expect(mcpTamDenetlenir({ cikar: ['supabase', 'git push'] }, 'coolify-ofis')).toBe(true);
    for (const cikar of [['mcp.dis'], ['coolify-ofis'], ['mcp__coolify-ofis__deploy']]) {
      expect(mcpTamDenetlenir({ cikar }, 'coolify-ofis')).toBe(false);
    }
  });

  it('ofis-finans: odeme_sil ve fatura_toplu_gerekmez her koşulda silme.kalici, diğerleri serbest', () => {
    const sdk = { name: 'ofis-finans', source: 'sdk' };
    for (const ad of ['mcp__ofis-finans__odeme_sil', 'mcp__ofis-finans__fatura_toplu_gerekmez']) {
      // Kalkan açık/kapalı, SDK kaynağı ve PreToolUse (mcpServer yok), cikar muafiyeti olsa bile kartlanır.
      expect(degerlendir({ ad, girdi: { id: 'k-1' }, mcpServer: sdk }, kosu())?.tur).toBe('silme.kalici');
      expect(degerlendir({ ad, girdi: { id: 'k-1' } }, kosu())?.tur).toBe('silme.kalici');
      expect(degerlendir({ ad, girdi: { id: 'k-1' }, mcpServer: sdk }, kosu({ kalkan: false }))?.tur).toBe('silme.kalici');
      expect(degerlendir({ ad, girdi: {} }, kosu(), { cikar: ['mcp.dis', 'ofis-finans', ad, 'silme.kalici'] })?.tur).toBe('silme.kalici');
      expect(degerlendir({ ad, girdi: {}, mcpServer: sdk }, kosu({ erisim: 'aracsiz' }))).toBeUndefined();
    }
    for (const ad of ['mcp__ofis-finans__ozet', 'mcp__ofis-finans__odeme_ekle', 'mcp__ofis-finans__create_payment']) {
      expect(degerlendir({ ad, girdi: { action: 'create' }, mcpServer: sdk }, kosu())).toBeUndefined();
      // Kaynak yoksa muafiyet yok: sıradan MCP sınıflandırması (yazan eylem kart ister).
      expect(degerlendir({ ad, girdi: { action: 'create' } }, kosu())).toBeDefined();
    }
    // Ad ile kaynak adı çelişirse finans muafiyeti yok: sıradan MCP kararı uygulanır.
    const celiski = { ad: 'mcp__ofis-finans__odeme_ekle', girdi: { action: 'create' }, mcpServer: { name: 'baska', source: 'claudeai' } };
    expect(degerlendir(celiski, kosu())?.tur).toBe(degerlendir({ ...celiski, ad: 'mcp__baska__odeme_ekle' }, kosu())?.tur);
    // Silme kartı hedef alacağı ve sebebi, toplu kart kart kimliği ve kalem özetini gösterir.
    const sil = degerlendir({ ad: 'mcp__ofis-finans__odeme_sil', girdi: { musteriId: 'm-1', odemeId: 'o-9', sebep: 'Yanlış kayıt' }, mcpServer: sdk }, kosu());
    expect(sil?.ozet).toContain('alacak=o-9');
    expect(sil?.ozet).toContain('sebep: Yanlış kayıt');
    const toplu = degerlendir({ ad: 'mcp__ofis-finans__fatura_toplu_gerekmez', girdi: { oneriId: 12, kalemOzeti: 'abc', gerekce: 'Geçmiş' } }, kosu());
    expect(toplu?.ozet).toContain('kart=12');
    expect(toplu?.ozet).toContain('kalem özeti=abc');
    // SDK dışı aynı adlı sunucu serbest sayılmaz.
    expect(degerlendir(
      { ad: 'mcp__ofis-finans__odeme_pay', girdi: {}, mcpServer: { name: 'ofis-finans', source: 'claudeai' } }, kosu(),
    )?.tur).toBe('odeme');
  });
});
