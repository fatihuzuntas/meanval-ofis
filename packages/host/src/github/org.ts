import type { HizSiniri, SenkronHatasi } from '@ofis/contracts';
import type { GhIstemcisi } from './ghIstemci.js';
import type { EnvanterPartisi } from './tekillestir.js';
import { githubRepoMu } from './uzlastirma.js';

function nesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

export async function orgleriTara(
  istemci: GhIstemcisi,
  saat: () => number,
  partiler: EnvanterPartisi[],
  hatalar: SenkronHatasi[],
  kisitliOrgler: Set<string>,
  bosOrgler: Set<string>,
  sayfaBilgisi: Record<string, number[]>,
): Promise<HizSiniri | null> {
  let hizSiniri: HizSiniri | null = null;
  const orgRes = await istemci.apiSayfali('user/orgs?per_page=100');
  if (!orgRes.ok) {
    hatalar.push({ kapsam: 'user/orgs', kod: orgRes.kod, httpDurum: orgRes.httpDurum, mesaj: orgRes.mesaj, zamanMs: saat() });
    return hizSiniri;
  }
  const orgAdlari = orgRes.ogeler.flatMap((o) =>
    nesneMi(o) && typeof o['login'] === 'string' && /^[a-z\d][a-z\d-]*$/i.test(o['login']) ? [o['login']] : []);
  if (orgRes.kip === 'empty' || orgAdlari.length !== orgRes.ogeler.length) {
    hatalar.push({ kapsam: 'user/orgs', kod: 'gecersiz_yanit', httpDurum: null, mesaj: 'Örgüt sayfası eksik veya geçersiz', zamanMs: saat() });
  }
  sayfaBilgisi['orglar'] = orgRes.sayfalar.map((sf) => sf.length);
  for (const org of new Set(orgAdlari)) {
    const baslikRes = await istemci.apiBaslikli(`orgs/${org}/repos?type=all&per_page=1`);
    if (!baslikRes.ok) {
      if (baslikRes.baslik?.hizSiniri) hizSiniri = baslikRes.baslik.hizSiniri;
      if (baslikRes.kod === 'sso' || baslikRes.kod === 'izin') kisitliOrgler.add(org);
      hatalar.push({ kapsam: `orgs/${org}/repos`, kod: baslikRes.kod, httpDurum: baslikRes.httpDurum, mesaj: baslikRes.mesaj, zamanMs: saat() });
      continue;
    }
    if (baslikRes.baslik.hizSiniri.kalan !== null) hizSiniri = baslikRes.baslik.hizSiniri;
    if (baslikRes.baslik.ssoGerekli) {
      kisitliOrgler.add(org);
      hatalar.push({ kapsam: `orgs/${org}/repos`, kod: 'sso', httpDurum: baslikRes.baslik.httpDurum, mesaj: 'SAML SSO gerekli', zamanMs: saat() });
      continue;
    }
    const orgRepoRes = await istemci.apiSayfali(`orgs/${org}/repos?type=all&per_page=100`);
    if (!orgRepoRes.ok) {
      if (orgRepoRes.kod === 'sso' || orgRepoRes.kod === 'izin') kisitliOrgler.add(org);
      hatalar.push({ kapsam: `orgs/${org}/repos`, kod: orgRepoRes.kod, httpDurum: orgRepoRes.httpDurum, mesaj: orgRepoRes.mesaj, zamanMs: saat() });
      continue;
    }
    const repolar = orgRepoRes.ogeler.filter(githubRepoMu);
    sayfaBilgisi[`org:${org}`] = orgRepoRes.sayfalar.map((sf) => sf.length);
    if (orgRepoRes.kip === 'empty' || repolar.length !== orgRepoRes.ogeler.length) {
      hatalar.push({ kapsam: `orgs/${org}/repos`, kod: 'gecersiz_yanit', httpDurum: null,
        mesaj: 'Örgüt repo sayfası eksik veya geçersiz', zamanMs: saat() });
    }
    if (repolar.length === 0) {
      const metaRes = await istemci.apiBaslikli(`orgs/${org}`);
      if (metaRes.ok && !metaRes.baslik.ssoGerekli && nesneMi(metaRes.veri) &&
          metaRes.veri['public_repos'] === 0 && metaRes.veri['total_private_repos'] === 0) {
        bosOrgler.add(org);
      } else {
        kisitliOrgler.add(org);
        hatalar.push({ kapsam: `orgs/${org}/repos`, kod: metaRes.ok ? 'izin' : metaRes.kod,
          httpDurum: metaRes.ok ? metaRes.baslik.httpDurum : metaRes.httpDurum,
          mesaj: 'Örgütün boş olduğu doğrulanamadı', zamanMs: saat() });
      }
    } else {
      partiler.push({ kapsam: `orgs/${org}/repos`, rolIpucu: 'org_member', repolar });
    }
  }
  return hizSiniri;
}
