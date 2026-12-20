// İsteğe bağlı LaunchAgent plist ÜRETİCİSİ (plan §11.4): yalnız metin üretir, dosya yazmaz ve
// launchctl çağırmaz; kurulumu kullanıcı yapar. `RunAtLoad` açık, `KeepAlive` yok (host boştayken kendini kapatır).
import { isAbsolute } from 'node:path';

export interface LaunchAgentGirdisi {
  /** Ters alan adı etiketi; varsayılan com.meanval.ofis.host. */
  etiket?: string;
  /** Node 24 ikilisinin mutlak yolu. */
  nodeYolu: string;
  /** Host giriş dosyasının mutlak yolu. */
  hostYolu: string;
  /** Log dizini (mutlak); stdout/stderr buraya yazılır. */
  logDizini: string;
}

export const LAUNCH_AGENT_ETIKETI = 'com.meanval.ofis.host';

function xmlKacis(m: string): string {
  return m.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function mutlak(ad: string, yol: string): void {
  if (!isAbsolute(yol) || /[\0\n\r]/.test(yol)) throw new RangeError(`${ad} mutlak ve tek satırlı yol olmalı`);
}

export function launchAgentPlist(g: LaunchAgentGirdisi): string {
  const etiket = g.etiket ?? LAUNCH_AGENT_ETIKETI;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(etiket)) throw new RangeError('Geçersiz LaunchAgent etiketi');
  mutlak('nodeYolu', g.nodeYolu);
  mutlak('hostYolu', g.hostYolu);
  mutlak('logDizini', g.logDizini);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlKacis(etiket)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlKacis(g.nodeYolu)}</string>
    <string>${xmlKacis(g.hostYolu)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xmlKacis(`${g.logDizini}/host.out.log`)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlKacis(`${g.logDizini}/host.err.log`)}</string>
</dict>
</plist>
`;
}

/** Kullanıcının elle uygulayacağı adımlar (uygulama bunları çalıştırmaz). */
export function launchAgentKurulumAdimlari(etiket = LAUNCH_AGENT_ETIKETI): string[] {
  const hedef = `~/Library/LaunchAgents/${etiket}.plist`;
  return [
    `Üretilen plist'i ${hedef} olarak kaydet (izin 0644).`,
    `Yükle: launchctl bootstrap gui/$(id -u) ${hedef}`,
    `Kaldır: launchctl bootout gui/$(id -u) ${hedef} ve dosyayı sil.`,
  ];
}
