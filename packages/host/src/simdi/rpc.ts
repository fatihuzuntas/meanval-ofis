import { SimdiDurumParamsSemasi, type SimdiDurumSonucu } from '@ofis/contracts';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { coolifyKayitGorunumu } from '../ortamlar/coolify/kayitGorunumu.js';
import { opakAdCozucu, type OrtamKayitModu } from '../ortamlar/coolify/rpc.js';
import type { SimdiServisi } from './servis.js';

/**
 * Kayıt modu görünümü (D8, W10a): Coolify uygulama adı/FQDN/kimliği, serbest hesap etiketi ve oturum
 * klasörü host'tan çıkmaz; kullanıcı tanımlı hesap ve çalışan kimliği kararlı opak takma ada iner
 * (aynı hesap Şu An ve Hesaplar'da aynı ad). Kalan kimlikler çıkışta sunum()'dan geçer.
 */
export function simdiKayitGorunumu(s: SimdiDurumSonucu, kayit: OrtamKayitModu): SimdiDurumSonucu {
  const opak = opakAdCozucu(kayit);
  const hesap = (id: string | null) => (id === null ? null : opak('hesap', id));
  return {
    ...s,
    employees: s.employees.map(e => ({
      ...e, calisanId: opak('calisan', e.calisanId), hesapId: hesap(e.hesapId), hesapEtiketi: null,
    })),
    sessions: s.sessions.map(o => ({ ...o, cwd: null, hesapId: hesap(o.hesapId) })),
    deployments: coolifyKayitGorunumu(s.deployments, kayit.etkin()),
    quotas: s.quotas.map(q => ({ ...q, hesapId: opak('hesap', q.hesapId), hesapEtiketi: null })),
  };
}

export function simdiMetotlariKaydet(sunucu: Pick<IpcSunucusu, 'metotKaydet'>, servis: SimdiServisi, kayit?: OrtamKayitModu): void {
  sunucu.metotKaydet('simdi.durum', async (p) => {
    const sonuc = SimdiDurumParamsSemasi.safeParse(p ?? {});
    if (!sonuc.success) throw new IpcHatasi('gecersiz_istek', 'Şu An filtreleri geçersiz');
    await servis.gozle(true);
    const durum = servis.durum(sonuc.data);
    return kayit?.acik() === true ? simdiKayitGorunumu(durum, kayit) : durum;
  });
}
