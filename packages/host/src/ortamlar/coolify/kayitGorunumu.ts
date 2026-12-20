// Kayıt modu Coolify görünümü (D8 rpc.ts:10, plan §8.5, Risk 10): uzak uygulamanın adı, alan adı ve
// kimliği renderer'a hiç ulaşmaz. Ad "Uygulama N", FQDN boş; ofis.yaml'da eşlenmemiş uygulamanın ve
// deploy kaydının kimliği takma kimliğe iner. Eşlenen uygulamanın uuid'i (kullanıcının YAML'ındaki opak kimlik) kalır.
import type { CoolifyPaneli, OfisYaml } from '@ofis/contracts';

function eslenenUuidler(veri: OfisYaml | null): Set<string> {
  const uuidler = new Set<string>();
  for (const p of Object.values(veri?.projeler ?? {})) {
    const uuid = p.canli?.coolify?.uuid;
    if (uuid) uuidler.add(uuid);
  }
  return uuidler;
}

export function coolifyKayitGorunumu(paneller: readonly CoolifyPaneli[], veri: OfisYaml | null): CoolifyPaneli[] {
  const eslenen = eslenenUuidler(veri);
  let sira = 0;
  return paneller.map((panel) => ({
    ...panel,
    uygulamalar: panel.uygulamalar.map((u) => {
      sira += 1;
      return {
        ...u,
        uuid: eslenen.has(u.uuid) ? u.uuid : `uygulama-${sira}`,
        ad: `Uygulama ${sira}`,
        fqdn: [],
        sonDeploy: u.sonDeploy === null ? null : { ...u.sonDeploy, deploymentUuid: `deploy-${sira}` },
      };
    }),
  }));
}
