// M13 Codex Blender profili kompozisyonu (plan §6.4, §23): yalnız `calisanlar[].mcpProfili: blender`
// çalışanın koşusu, probe'u hazır olan tek Blender sunucusunu yükler. Probe: sunucuyla MCP el sıkışması
// (initialize + tools/list; araç çağrısı yok, sağlayıcı CLI yok, sıfır token) ve yalnız kullanıcının
// "Yokla" eylemiyle (`yetenek.yokla` → Codex özellik yoklaması). Probe kaydı yoksa profil hazır değildir.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import type { KosuTanimi, OfisYaml } from '@ofis/contracts';
import {
  blenderMcpArgumanlari, blenderProfilDurumu, blenderProfilOzeti, blenderTanimiDogrula,
  type BlenderMcpTanimi, type McpProfilDurumu, type McpProfilProbeKaydi,
} from '../adapters/codex/mcpProfili.js';
import type { Db } from '../db.js';
import { varsayilanPsOku } from '../ortamlar/mcp-envanter/surec.js';
import type { MCPYoklamaSonucu } from '../ortamlar/mcp-envanter/tipler.js';
import { sunucuYokla } from '../ortamlar/mcp-envanter/yoklayici.js';
import type { OzellikYoklayici } from '../yetenek/probe.js';

const TUR = 'codex_mcp_profili';
const HEDEF = 'blender';

export interface BlenderProfilKurulumu {
  db: Db;
  etkin: () => OfisYaml | null;
  log: (s: string) => void;
  saat?: () => number;
  /** Test: el sıkışma yoklayıcısı (varsayılan S9 `sunucuYokla`). */
  elSikis?: (t: BlenderMcpTanimi) => Promise<MCPYoklamaSonucu>;
}

export interface BlenderProfili {
  durum(): McpProfilDurumu;
  /** Koşu argümanları: yalnız Blender profilli çalışan + hazır probe; aksi halde null (MCP yüklenmez). */
  argumanlar(t: KosuTanimi): string[] | null;
  yokla(): Promise<McpProfilDurumu>;
}

function tanim(veri: OfisYaml | null): BlenderMcpTanimi | undefined {
  const b = veri?.codex?.blenderMcp;
  return b === undefined ? undefined : { komut: b.komut, argumanlar: b.argumanlar ?? [] };
}

function varsayilanElSikis(t: BlenderMcpTanimi): Promise<MCPYoklamaSonucu> {
  const home = homedir();
  return sunucuYokla({
    saglayici: 'codex', kaynak: 'ofis.yaml', ad: HEDEF, tasiyici: 'stdio', komutYolu: t.komut, args: [...t.argumanlar],
    url: null, envDegerleri: {}, baslikAnahtarlari: [], cwd: null, devreDisi: false,
  }, {
    zamanAsimiMs: 15_000, kaynakListele: false, deneme: home, home, artikBeklemeMs: 400,
    spawnFn: spawn,
    psOku: varsayilanPsOku, baslatildi: () => undefined,
  });
}

export function blenderProfiliKur(k: BlenderProfilKurulumu): BlenderProfili {
  const saat = k.saat ?? Date.now;
  const probeOku = (): McpProfilProbeKaydi | null => {
    const r = k.db.get<{ data_json: string }>('SELECT data_json FROM env_snapshot WHERE kind = ? AND target = ?', TUR, HEDEF);
    if (r === undefined) return null;
    try {
      const v = JSON.parse(r.data_json) as Partial<McpProfilProbeKaydi>;
      return typeof v.profilOzeti === 'string' && typeof v.zaman === 'number' && typeof v.toolSayisi === 'number'
        && typeof v.durum === 'string' ? v as McpProfilProbeKaydi : null;
    } catch {
      return null;
    }
  };
  const durum = (): McpProfilDurumu => blenderProfilDurumu(tanim(k.etkin()), probeOku(), saat());
  return {
    durum,
    argumanlar(t) {
      const veri = k.etkin();
      if (veri?.calisanlar?.find(c => c.id === t.calisanId)?.mcpProfili !== 'blender') return null;
      const d = tanim(veri);
      if (d === undefined || durum() !== 'hazir') {
        k.log('blender profili: bağlantı gerekli (probe yok/bayat); koşu MCP\'siz sürer');
        return null;
      }
      return blenderMcpArgumanlari(d);
    },
    async yokla() {
      const d = tanim(k.etkin());
      if (d === undefined) return 'yapilandirilmamis';
      try {
        blenderTanimiDogrula(d);
      } catch {
        return 'baglanti_gerekli';
      }
      const y = await (k.elSikis ?? varsayilanElSikis)(d).catch((): MCPYoklamaSonucu => ({ durum: 'cikti', artikSurec: 0 }));
      const kayit: McpProfilProbeKaydi = {
        profilOzeti: blenderProfilOzeti(d), zaman: saat(), durum: y.durum, toolSayisi: y.toolSayisi ?? 0,
      };
      k.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES (?, ?, ?, ?)
        ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
      TUR, HEDEF, kayit.zaman, JSON.stringify(kayit));
      return durum();
    },
  };
}

/** Codex özellik yoklamasına (kullanıcı "Yokla" eylemi) Blender profil probe'unu ekler. */
export function blenderliOzellikYoklayici(temel: OzellikYoklayici, profil: BlenderProfili, log: (s: string) => void): OzellikYoklayici {
  return async (saglayici) => {
    const sonuc = await temel(saglayici);
    if (saglayici === 'codex') {
      await profil.yokla().then(d => log(`blender profili: ${d}`)).catch(() => log('blender profili yoklanamadı'));
    }
    return sonuc;
  };
}
