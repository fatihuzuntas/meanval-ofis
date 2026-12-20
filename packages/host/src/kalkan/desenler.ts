import type { KosuOlayiGovdesi, OfisYaml } from '@ofis/contracts';

export type DisEylemTuru = Extract<KosuOlayiGovdesi, { type: 'waiting_permission' }>['tur'];
export type KalkanAyari = NonNullable<OfisYaml['kalkan']>;

interface KomutDeseni { onek: string; tur: DisEylemTuru; }

const GRUPLAR: readonly [DisEylemTuru, readonly string[]][] = [
  ['git.push', ['git push']],
  ['deploy', [
    'vercel --prod', 'vercel deploy --prod', 'netlify deploy --prod', 'netlify deploy -p',
    'docker push', 'docker image push', 'docker compose push', 'kubectl apply', 'kubectl rollout restart',
    'fly deploy', 'firebase deploy', 'railway up', 'coolify deploy', 'coolify restart', 'coolify stop',
  ]],
  ['yayin', ['npm publish', 'pnpm publish', 'yarn npm publish', 'bun publish', 'gh release create',
    'gh release upload', 'gh release edit', 'gh release delete', 'gh pr merge', 'wrangler pages deploy', 'npx wrangler pages deploy']],
  ['mesaj', ['sendmail', 'mail', 'mailx', 'mutt', 'osascript -e display notification', 'telegram send', 'twilio api:core:messages:create']],
  ['odeme', ['stripe charges create', 'stripe refunds create', 'stripe payment_intents confirm',
    'stripe payment_intents create', 'stripe payouts create', 'stripe transfers create']],
  ['db.canli', [
    'prisma migrate deploy', 'npx prisma migrate deploy', 'pnpm prisma migrate deploy',
    'pnpm exec prisma migrate deploy', 'drizzle-kit push', 'npx drizzle-kit push', 'pnpm exec drizzle-kit push',
    'supabase db push', 'supabase migration up',
  ]],
  ['silme.kalici', ['gh repo delete', 'aws s3 rm', 'aws s3 rb', 'aws s3api delete-bucket',
    'aws rds delete-db-instance', 'gcloud storage rm', 'gsutil rm', 'dropdb']],
  ['uzak.kabuk', ['ssh', 'scp', 'sftp', 'rsync']],
];

export const KOMUT_DESENLERI: readonly KomutDeseni[] = GRUPLAR.flatMap(
  ([tur, oneriler]) => oneriler.map(onek => ({ onek, tur })),
);

export const BETIK_DESENLERI = [
  ['^(npm|pnpm|yarn|bun) (run )?deploy[^ ]*($| )', 'deploy'],
  ['^(npm|pnpm|yarn|bun) (run )?db:push[^ ]*($| )', 'db.canli'],
] as const satisfies readonly [string, DisEylemTuru][];

export function onekEslesir(deger: string, onek: string): boolean {
  return deger === onek || deger.startsWith(`${onek} `) || deger.startsWith(`${onek}=`);
}

export function varsayilanDesenler(ayar: KalkanAyari = {}): KomutDeseni[] {
  return KOMUT_DESENLERI.filter(({ onek, tur }) => !ayar.cikar?.includes(onek) && !ayar.cikar?.includes(tur));
}

/** Kalkan bu MCP sunucusunun her yazma aracını kartla değerlendiriyor mu (`cikar` muafiyeti yok mu)? */
export function mcpTamDenetlenir(ayar: KalkanAyari, sunucu: string): boolean {
  const s = sunucu.toLowerCase();
  return !(ayar.cikar ?? []).some(c => {
    const k = c.toLowerCase();
    return k === 'mcp.dis' || k === s || k.startsWith('mcp__' + s + '__');
  });
}

export function claudeAskKurallari(ayar: KalkanAyari): string[] {
  return [
    ...varsayilanDesenler(ayar).map(({ onek }) => `Bash(${onek}:*)`),
    ...['rm', 'rmdir', 'unlink', 'curl', 'psql', 'mysql', 'mariadb', 'git'].map(onek => `Bash(${onek}:*)`),
    // `coolify-ofis`: projeye enjekte edilen sunucu (ask kuralı tam ad eşler; karar.ts /^coolify/ ile ayrıca yakalar).
    ...['coolify', 'coolify-ofis', 'supabase', ...(ayar.disMcp ?? [])].filter(ad => /^[a-z0-9_-]+$/i.test(ad))
      .map(ad => `mcp__${ad}__*`),
  ];
}

export function agyAskKurallari(ayar: KalkanAyari): string[] {
  return [
    ...varsayilanDesenler(ayar).map(({ onek }) => `command(${onek})`),
    ...BETIK_DESENLERI.filter(([desen, tur]) => !ayar.cikar?.includes(`regex:${desen}`) && !ayar.cikar?.includes(tur))
      .map(([desen]) => `command(regex:${desen})`),
    ...['psql', 'mysql', 'mariadb'].filter(onek => !ayar.cikar?.includes(onek) && !ayar.cikar?.includes('db.canli'))
      .map(onek => `command(${onek})`),
    ...(!ayar.cikar?.includes('rm -rf') ? ['command(rm -rf)'] : []),
    ...(ayar.ekKomutlar ?? []).map(onek => `command(${onek})`),
    // S3 §6 (22 Kas ölçümü): agy `mcp(...)` önek eşlemez; yalnız tam araç adı ya da `mcp(sunucu/*)`.
    // Yazma araçlarının tam adları sunucuya göre değiştiği için dış MCP sunucusunun TÜM araçları sorulur
    // (fail-closed: okuma da kart üretir; agy'de araç bazında ayrım yapılamaz).
    ...['coolify', 'supabase', ...(ayar.disMcp ?? [])].filter(ad => /^[a-z0-9_-]+$/i.test(ad))
      .filter(ad => !ayar.cikar?.includes(ad) && !ayar.cikar?.includes('mcp.dis'))
      .map(ad => 'mcp(' + ad + '/*)'),
  ];
}
