// IANA RDAP bootstrap (https://data.iana.org/rdap/dns.json) yerel alt kümesi; elle güncellenir.
// URL'ler dosyadan alındı. Tabloda olmayan TLD (örn. .tr, .io, .me) `desteklenmiyor` olur.

/** Kopyalanan dosyanın `publication` günü. */
export const RDAP_BOOTSTRAP_TARIHI = '2026-11-20';

const KOK_GRUPLARI: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['https://rdap.verisign.com/com/v1/', ['com']],
  ['https://rdap.verisign.com/net/v1/', ['net']],
  ['https://rdap.publicinterestregistry.org/rdap/', ['org']],
  ['https://rdap.identitydigital.services/rdap/', [
    'info', 'ai', 'agency', 'digital', 'studio', 'academy', 'games', 'live', 'life', 'world', 'today', 'news',
    'media', 'email', 'company', 'solutions', 'services', 'software', 'systems', 'network', 'group', 'global',
    'pro', 'mobi', 'asia', 'team', 'tools', 'works', 'zone', 'center', 'city', 'plus', 'expert', 'consulting',
    'marketing', 'education', 'school', 'codes',
  ]],
  ['https://rdap.nic.biz/', ['biz']],
  ['https://pubapi.registry.google/rdap/', ['app', 'dev', 'page']],
  ['https://rdap.centralnic.com/xyz/', ['xyz']],
  ['https://rdap.radix.host/rdap/', ['online', 'site', 'store', 'tech', 'website', 'space', 'fun', 'host']],
  ['https://rdap.gmoregistry.net/rdap/', ['shop']],
  ['https://rdap.nic.tv/', ['tv']],
  ['https://tld-rdap.verisign.com/cc/v1/', ['cc']],
  ['https://rdap.nominet.uk/uk/', ['uk']],
  ['https://rdap.sidn.nl/', ['nl']],
  ['https://rdap.nic.fr/', ['fr']],
  ['https://rdap.cctld.au/rdap/', ['au']],
  ['https://rdap.ca.fury.ca/rdap/', ['ca']],
  ['https://rdap.nixiregistry.in/rdap/', ['in']],
  ['https://rdap.registry.cloud/rdap/', ['cloud']],
  ['https://rdap.nic.design/', ['design']],
  ['https://rdap.centralnic.com/art/', ['art']],
  ['https://rdap.blog.fury.ca/rdap/', ['blog']],
  ['https://rdap.nic.club/', ['club']],
  ['https://tld-rdap.verisign.com/name/v1/', ['name']],
  ['https://rdap.uniregistry.net/rdap/', ['link']],
  ['https://rdap.registry.click/rdap/', ['click']],
  ['https://rdap.zdnsgtld.com/top/', ['top']],
  ['https://rdap.nic.vip/', ['vip']],
  ['https://rdap.centralnic.com/icu/', ['icu']],
  ['https://rdap.nic.one/', ['one']],
];

/** TLD → RDAP temel URL'si (sonda `/`). */
export const RDAP_KOKLERI: ReadonlyMap<string, string> = new Map(
  KOK_GRUPLARI.flatMap(([kok, tldler]) => tldler.map((t) => [t, kok] as const)),
);

/** Keşif kapısının izinli kökleri (tekil). */
export const RDAP_KOK_URLLERI: readonly string[] = KOK_GRUPLARI.map(([kok]) => kok);

export function rdapKoku(tld: string): string | null {
  return RDAP_KOKLERI.get(tld) ?? null;
}
