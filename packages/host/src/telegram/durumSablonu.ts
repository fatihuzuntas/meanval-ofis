// `/durum` yanıtı (plan §21.4, M13): son Şu An anlık görüntüsünden sabit şablon. AI çağırmaz.
// Yalnız sayılar ve sabit metin: proje/kişi/uygulama adı, yol, argv ya da sır taşımaz (kayıt modu
// açıkken de aynı metin güvenlidir).
import type { SimdiDurumSonucu } from '@ofis/contracts';

export function saatMetni(ms: number): string {
  const t = new Date(ms);
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}

export function durumMetniOlustur(d: SimdiDurumSonucu): string {
  const calisan = d.employees.length;
  const onayda = d.employees.filter(c => c.durum === 'onay_bekliyor').length;
  const limitte = d.employees.filter(c => c.durum === 'limit_bekliyor').length;
  const uygulama = d.applications.filter(a => a.source === 'proc').length;
  const saglikli = d.applications.filter(a => a.source === 'proc' && a.durum === 'saglikli').length;
  const dis = d.sessions.filter(o => o.kapsam === 'dis' && o.durum === 'acik').length;
  const incelenen = d.deployments.filter(p => p.durum === 'incelendi').length;
  const suren = d.deployments.flatMap(p => p.uygulamalar).filter(u =>
    u.sonDeploy?.deploymentStatus === 'in_progress' || u.sonDeploy?.deploymentStatus === 'queued').length;
  const sagliksiz = d.deployments.flatMap(p => p.uygulamalar).filter(u => u.saglik === 'sagliksiz').length;
  const eski = [...d.employees, ...d.applications, ...d.sessions, ...d.deployments].some(r => r.stale);
  return [
    `Ofis durumu (${saatMetni(d.observedAt)})`,
    `Çalışan: ${calisan} (onay bekleyen ${onayda}, limitte ${limitte})`,
    `Uygulama: ${uygulama} (sağlıklı ${saglikli})`,
    `Dış CLI oturumu: ${dis}`,
    `Coolify: ${incelenen}/${d.deployments.length} panel incelendi, süren deploy ${suren}, sağlıksız ${sagliksiz}`,
    `Bekleyen onay: ${d.bekleyenOnay}`,
    ...(eski ? ['Not: bazı gözlemler eski.'] : []),
  ].join('\n');
}

export interface GenisDurumEki {
  /** PIN oturumunun bitiş anı (ms); yoksa null. */
  oturumBitis: number | null;
  bekleyen: { kalkan: number; plan: number; uzaktan: number };
}

/**
 * Oturumlu `/durum` (K3): temel şablon + oturum bitişi, bekleyen kartlar, süren görevler ve çalışan
 * uygulamalar (en çok 5'er). Kimlik taşır; kayıt modunda çağıran temel şablona döner. AI çağrısı yok.
 */
export function genisDurumMetni(d: SimdiDurumSonucu, ek: GenisDurumEki): string {
  const gorevler = d.employees.slice(0, 5).map(c => `- ${c.gorevId.slice(0, 8)} ${c.calisanId} (${c.durum})`);
  const uygulamalar = d.applications.filter(a => a.source === 'proc' && a.projeId !== null)
    .slice(0, 5).map(a => `- ${a.projeId ?? '?'}:${a.profilId ?? '?'}${a.durum === null ? '' : ` (${a.durum})`}`);
  const b = ek.bekleyen;
  return [
    durumMetniOlustur(d),
    ek.oturumBitis === null ? 'Oturum: kapalı' : `Oturum: ${saatMetni(ek.oturumBitis)}'e kadar açık`,
    `Bekleyen kart: kalkan ${b.kalkan}, plan ${b.plan}, uzaktan ${b.uzaktan}`,
    ...(gorevler.length === 0 ? ['Süren görev yok.'] : ['Süren görevler:', ...gorevler]),
    ...(uygulamalar.length === 0 ? ['Çalışan uygulama yok.'] : ['Çalışan uygulamalar:', ...uygulamalar]),
  ].join('\n');
}
