// MCP envanteri sözleşmesi (docs/spike/s9-mcp.md §5). Çıktı sır içermez.
import type { spawn } from 'node:child_process';

export type MCPSaglayici = 'claude' | 'codex' | 'agy';
export type MCPTasiyici = 'stdio' | 'http' | 'sse';

export interface MCPEnvanterIstegi {
  /** Okunacak yapılandırmalar (yalnız okuma). */
  kaynaklar: MCPSaglayici[];
  /** `.mcp.json` aranacak proje dizinleri (Claude). */
  projeDizinleri?: string[];
  /** false: yalnız envanter, süreç başlatma yok. */
  yokla: boolean;
  /** Yalnız bu adlar. */
  sunucuFiltre?: string[];
  /** resources/list; varsayılan false (sunucu kendi ağ okumasını yapabilir). */
  kaynakListele?: boolean;
  /** Varsayılan 15000, üst sınır 60000. */
  zamanAsimiMs?: number;
  /** Varsayılan 3. */
  esZamanli?: number;
}

export type MCPYoklamaDurumu = 'basladi' | 'rpc-reddi' | 'cikti' | 'zaman-asimi' | 'atlandi';

export interface MCPYoklamaSonucu {
  durum: MCPYoklamaDurumu;
  neden?: string;
  sunucuAdi?: string;
  surum?: string;
  protokol?: string;
  yetenekler?: string[];
  toolSayisi?: number;
  toolAdlari?: string[];
  kaynakSayisi?: number;
  sureMs?: number;
  artikSurec: number;
}

export interface MCPKaydi {
  saglayici: MCPSaglayici;
  kaynak: string;
  ad: string;
  tasiyici: MCPTasiyici;
  /** Yalnız basename. */
  komut: string | null;
  argvMaskeli: string[];
  /** Uzak sunucuda yalnız origin. */
  host: string | null;
  envAnahtarlari: string[];
  baslikAnahtarlari: string[];
  /** `${VAR}` kaldı mı (yoklama yanlış kapsamı doğru gösterebilir). */
  genisletilmemisDegisken: boolean;
  devreDisi: boolean;
  /** Yazma yetenekli tool adı görüldü mü (yalnız etiket; çağrılmaz). */
  yazmaYetenekli: boolean;
  yoklama: MCPYoklamaSonucu;
}

export interface MCPEnvanterSonucu {
  zaman: number;
  kayitlar: MCPKaydi[];
  /** Yoklama boyunca başlatılan komutlardan sağlayıcı CLI olanların sayısı (hep 0 olmalı). */
  saglayiciCliBaslatildi: number;
}

/** Yapılandırmadan okunan, sır DEĞERİ içeren dahili kayıt: asla dışarı verilmez. */
export interface HamSunucu {
  saglayici: MCPSaglayici;
  kaynak: string;
  projeKaynak?: string;
  ad: string;
  tasiyici: MCPTasiyici;
  komutYolu: string | null;
  args: string[];
  url: string | null;
  envDegerleri: Record<string, string>;
  baslikAnahtarlari: string[];
  cwd: string | null;
  devreDisi: boolean;
}

export interface PsSatiri {
  pid: number;
  pgid: number;
  comm: string;
}

export interface EnvanterSecenekleri {
  /** Varsayılan os.homedir(); testte sahte ev dizini. */
  home?: string;
  /** Test için süreç başlatıcı (varsayılan node:child_process.spawn). */
  surecBaslat?: typeof spawn;
  /** Test için `ps` okuyucu. */
  psOku?: () => Promise<PsSatiri[]>;
  /** Öldürme sonrası artık süreç denetimi öncesi bekleme (varsayılan 400). */
  artikBeklemeMs?: number;
}

/** Hiçbir koşulda başlatılmayan sağlayıcı CLI adları. */
export const SAGLAYICI_CLI_ADLARI: ReadonlySet<string> = new Set([
  'claude', 'codex', 'agy', 'gemini', 'antigravity', 'CodexCLI',
]);
