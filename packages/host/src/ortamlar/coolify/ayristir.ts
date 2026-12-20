import { redact, type CoolifyDeploy, type CoolifySaglik, type CoolifyUygulamasi } from '@ofis/contracts';
import { z } from 'zod';

const Uygulama = z.object({
  uuid: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/), name: z.unknown().optional(),
  status: z.unknown().optional(), is_health_check_enabled: z.unknown().optional(), fqdn: z.unknown().optional(),
});
const Deploy = z.object({
  deployment_uuid: Uygulama.shape.uuid, status: z.unknown().optional(),
  started_at: z.unknown().optional(), created_at: z.unknown().optional(), finished_at: z.unknown().optional(), updated_at: z.unknown().optional(),
});
const DeployListesi = z.union([z.array(z.unknown().optional()), z.object({ deployments: z.array(z.unknown().optional()) })]);
const Durum = z.enum(['running', 'exited', 'degraded', 'restarting', 'starting', 'stopped']);
const DeployDurumu = z.enum(['queued', 'in_progress', 'finished', 'failed', 'cancelled']);

function zaman(deger: unknown): number | null {
  if (typeof deger !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(deger)) return null;
  const iso = deger.replace(' ', 'T');
  const ms = Date.parse(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function fqdnCoz(deger: unknown, token: string): string[] {
  if (typeof deger !== 'string') return [];
  const alanlar = new Set<string>();
  for (const alan of deger.split(',').slice(0, 32)) {
    try {
      const ham = alan.trim();
      const url = new URL(ham.includes('://') ? ham : `https://${ham}`);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
        || url.pathname !== '/' || url.hostname.length > 253 || !/^[a-z0-9][a-z0-9.-]*$/.test(url.hostname)
        || url.hostname.includes(token.toLowerCase()) || redact(url.hostname, { kayitliSirlar: [token] }) !== url.hostname) continue;
      alanlar.add(url.hostname);
    } catch {
      // Geçersiz adres atlanır.
    }
  }
  return [...alanlar];
}

function saglikCoz(durum: CoolifyUygulamasi['durum'], saglik: string | undefined, etkin: unknown): CoolifySaglik {
  if (etkin === false || etkin === 0 || etkin === '0') return 'healthcheck_yok';
  if (saglik === 'healthy' && durum === 'running') return 'saglikli';
  if (saglik === 'unhealthy' || ((etkin === true || etkin === 1 || etkin === '1') && ['stopped', 'exited'].includes(durum))) {
    return 'sagliksiz';
  }
  return 'bilinmiyor';
}

export function uygulamalariAyristir(ham: unknown, token: string): CoolifyUygulamasi[] | null {
  if (!Array.isArray(ham)) return null;
  const sonuc = new Map<string, CoolifyUygulamasi>();
  for (const deger of ham) {
    const kayit = Uygulama.safeParse(deger);
    if (!kayit.success || kayit.data.uuid.includes(token) || redact(kayit.data.uuid, { kayitliSirlar: [token] }) !== kayit.data.uuid) continue;
    const { uuid, name, status, is_health_check_enabled, fqdn } = kayit.data;
    const [calisma, saglik] = typeof status === 'string' ? status.split(':', 2) : [];
    const d = Durum.safeParse(calisma);
    const durum = d.success ? d.data : 'unknown';
    const ad = typeof name === 'string' && !name.includes(token) ? redact(name, { kayitliSirlar: [token] }).replace(/[\p{Cc}]/gu, '').slice(0, 160) : null;
    sonuc.set(uuid, {
      uuid, ad, durum, saglik: saglikCoz(durum, saglik, is_health_check_enabled), fqdn: fqdnCoz(fqdn, token),
      sonDeploy: null, deployIncelendi: false,
    });
  }
  return ham.length > 0 && sonuc.size === 0 ? null : [...sonuc.values()];
}

export function deploylariAyristir(ham: unknown, token: string): CoolifyDeploy[] | null {
  const liste = DeployListesi.safeParse(ham);
  if (!liste.success) return null;
  const deploylar: CoolifyDeploy[] = [];
  const satirlar = Array.isArray(liste.data) ? liste.data : liste.data.deployments;
  for (const deger of satirlar) {
    const k = Deploy.safeParse(deger);
    if (!k.success || k.data.deployment_uuid.includes(token) || redact(k.data.deployment_uuid, { kayitliSirlar: [token] }) !== k.data.deployment_uuid) continue;
    const d = DeployDurumu.safeParse(k.data.status);
    const durum = d.success ? d.data : 'unknown';
    deploylar.push({
      deploymentUuid: k.data.deployment_uuid, deploymentStatus: durum,
      deploymentStartedAt: zaman(k.data.started_at) ?? zaman(k.data.created_at),
      deploymentFinishedAt: ['finished', 'failed', 'cancelled'].includes(durum)
        ? zaman(k.data.finished_at) ?? zaman(k.data.updated_at) : null,
    });
  }
  return satirlar.length > 0 && deploylar.length === 0 ? null : deploylar.sort((a, b) => (b.deploymentStartedAt ?? 0) - (a.deploymentStartedAt ?? 0));
}
