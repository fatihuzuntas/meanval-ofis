// Kaynak yetenek matrisi (plan §23.2) — YALNIZ başlangıç tohumu. Durumu belirlemez: "hazır"
// yalnız capability_probe kaydından gelir (plan §23.4). Metinler sabittir; ad/sır taşımaz.
import type { KanitDuzeyi, McpYetenekKimligi, YetenekSaglayici, YetenekSatirKimligi } from '@ofis/contracts';

export type Gereksinim =
  | { tur: 'ozellik'; anahtar: string }
  | { tur: 'mcp'; anyOf: readonly McpYetenekKimligi[] };

export interface KatalogSatiri {
  id: YetenekSatirKimligi;
  ad: string;
  /** Birincil yönlendirme (plan §23.2); satır durumu bunlardan türetilir. */
  rota: readonly YetenekSaglayici[];
  gereksinim: Partial<Record<YetenekSaglayici, Gereksinim>>;
  tohum: Partial<Record<YetenekSaglayici, KanitDuzeyi>>;
  dogrudanUretimYok?: true;
  /** Elle devam yolu (hazır değilken gösterilir). */
  elleDevam: string;
}

const oz = (anahtar: string): Gereksinim => ({ tur: 'ozellik', anahtar });
const mcp = (...anyOf: McpYetenekKimligi[]): Gereksinim => ({ tur: 'mcp', anyOf });

export const YETENEK_KATALOGU: readonly KatalogSatiri[] = [
  { id: 'resim_uret', ad: 'Sıfırdan resim üretme', rota: ['codex', 'agy'],
    gereksinim: { codex: oz('image_gen'), agy: oz('generate_image') },
    tohum: { codex: 'denendi', agy: 'denendi' },
    elleDevam: 'Codex ya da agy uygulamasında resmi elle üretip dosyayı projeye ekle.' },
  { id: 'resim_duzenle', ad: 'Resim düzenleme', rota: ['codex', 'agy'],
    gereksinim: { codex: oz('image_gen'), agy: oz('generate_image') },
    tohum: { codex: 'yardim_dokuman', agy: 'yardim_dokuman' },
    elleDevam: 'Düzenlemeyi agy ya da Codex uygulamasında elle yap, çıktıyı projeye ekle.' },
  { id: 'vektor_svg', ad: 'Vektör, SVG, logo', rota: ['claude'],
    gereksinim: { claude: mcp('figma') },
    tohum: { claude: 'tahmin' },
    elleDevam: 'Figma bağlantısını masaüstü Claude uygulamasında kur ya da SVG kodunu elle iste.' },
  { id: 'ui_mockup', ad: 'UI mockup / ekran', rota: ['claude'],
    gereksinim: { claude: mcp('stitch', 'figma') },
    tohum: { claude: 'yardim_dokuman' },
    elleDevam: 'Stitch ya da Figma bağlantısını masaüstü Claude uygulamasında kur.' },
  // Video: Flow/Veo erişimi yalnız gerçek koşu kanıtı ya da kullanıcı beyanıyla görünür; sabit "yok" denmez.
  { id: 'video', ad: 'Video üretme/düzenleme', rota: ['agy'],
    gereksinim: { agy: oz('video_flow') },
    tohum: { agy: 'tahmin' },
    elleDevam: 'Flow/Veo erişimin varsa videoyu Flow ya da agy uygulamasında elle üret; montaj için ffmpeg ayrı iş.' },
  { id: 'ses_tts', ad: 'Ses / TTS', rota: [], gereksinim: {}, tohum: {}, dogrudanUretimYok: true,
    elleDevam: 'Doğrudan üretim yok; basit yerel seçenek macOS say komutu, ayrı etiketle.' },
  { id: 'web_arama', ad: 'Web arama', rota: ['agy', 'claude', 'codex'],
    gereksinim: { agy: oz('search_web'), claude: oz('WebSearch'), codex: oz('web_search') },
    tohum: { agy: 'yardim_dokuman', claude: 'yardim_dokuman', codex: 'yardim_dokuman' },
    elleDevam: 'Aramayı tarayıcıda elle yap ve sonucu görev notuna ekle.' },
  { id: 'url_oku', ad: 'URL okuma', rota: ['agy', 'claude'],
    gereksinim: { agy: oz('read_url_content'), claude: oz('WebFetch') },
    tohum: { agy: 'yardim_dokuman', claude: 'yardim_dokuman' },
    elleDevam: 'Sayfayı tarayıcıda aç, metni görev notuna yapıştır.' },
  { id: 'tarayici', ad: 'Tarayıcı otomasyonu', rota: ['agy', 'codex'],
    gereksinim: { agy: oz('browser_subagent'), claude: oz('browser'), codex: oz('browser') },
    tohum: { agy: 'yardim_dokuman', claude: 'yardim_dokuman', codex: 'yardim_dokuman' },
    elleDevam: 'Gerçek Chrome oturumu gerekiyorsa masaüstü Claude ile elle devam et.' },
  { id: 'masaustu', ad: 'Masaüstü kontrolü', rota: ['codex', 'claude'],
    gereksinim: { codex: oz('computer_use'), claude: oz('computer_use') },
    tohum: { codex: 'yardim_dokuman', claude: 'yardim_dokuman' },
    elleDevam: 'Masaüstü Claude ya da Codex uygulamasında uygulama iznini verip elle devam et.' },
  { id: 'dokuman', ad: 'Doküman docx/pdf/pptx/xlsx', rota: ['claude', 'codex'],
    gereksinim: { claude: oz('dokuman_skill'), codex: oz('documents') },
    tohum: { claude: 'yardim_dokuman', codex: 'yardim_dokuman' },
    elleDevam: 'Dokümanı masaüstü uygulamasında elle hazırla.' },
  { id: 'kod', ad: 'Kod frontend/backend', rota: ['claude', 'codex', 'agy'],
    gereksinim: { claude: oz('workspace_write'), codex: oz('workspace_write'), agy: oz('workspace_write') },
    tohum: { claude: 'yardim_dokuman', codex: 'yardim_dokuman', agy: 'yardim_dokuman' },
    elleDevam: 'Değişikliği çalışma kopyasında elle yap.' },
  { id: 'repo_oku', ad: 'Uzun bağlamlı repo okuma', rota: ['agy'],
    gereksinim: { agy: oz('add_dir'), claude: oz('explore'), codex: oz('repo_read') },
    tohum: { agy: 'yardim_dokuman', claude: 'yardim_dokuman', codex: 'yardim_dokuman' },
    elleDevam: 'Repoyu elle gez ya da başka bir sağlayıcıyla oku.' },
  { id: 'ga4_analitik', ad: 'Veri/analitik GA4', rota: ['claude'],
    gereksinim: { claude: mcp('ga4') },
    tohum: { claude: 'yardim_dokuman' },
    elleDevam: 'GA4 bağlantısını (analytics MCP) kur ya da raporu GA4 arayüzünden elle al.' },
  { id: 'coolify_deploy', ad: 'Deploy/altyapı Coolify', rota: ['claude', 'codex', 'agy'],
    gereksinim: { claude: mcp('coolify'), codex: mcp('coolify'), agy: mcp('coolify') },
    tohum: { claude: 'yardim_dokuman', codex: 'yardim_dokuman', agy: 'yardim_dokuman' },
    elleDevam: 'Coolify panelinden elle devam et; dış eylem kartı onayı olmadan deploy yok.' },
  { id: 'figma_tasarim', ad: 'Tasarım dosyaları Figma', rota: ['claude'],
    gereksinim: { claude: mcp('figma') },
    tohum: { claude: 'yardim_dokuman' },
    elleDevam: 'Figma bağlantısını masaüstü Claude uygulamasında kur ve elle devam et.' },
  { id: 'blender_3d', ad: '3D/Blender', rota: ['codex'],
    gereksinim: { codex: mcp('blender') },
    tohum: { codex: 'yardim_dokuman' },
    elleDevam: 'Blender MCP kalkan açık profilde yüklenmez; Blender işini masaüstünde elle yap.' },
];

export interface McpKatalogSatiri {
  id: McpYetenekKimligi;
  ad: string;
  /** Hangi sağlayıcıların yapılandırması bu yetenek için yoklanır. */
  saglayicilar: readonly YetenekSaglayici[];
  /** Sunucu adı (yapılandırma adı ya da sunucunun bildirdiği ad) bu desenle eşleşirse bağlı sayılır. */
  desen: RegExp;
  tohum: KanitDuzeyi;
  elleDevam: string;
}

export const MCP_KATALOGU: readonly McpKatalogSatiri[] = [
  { id: 'figma', ad: 'Figma', saglayicilar: ['claude'], desen: /figma/i, tohum: 'yardim_dokuman',
    elleDevam: 'Figma bağlayıcısını masaüstü Claude uygulamasında etkinleştir; headless eşdeğeri kanıtlı değil.' },
  { id: 'stitch', ad: 'Stitch', saglayicilar: ['claude'], desen: /stitch/i, tohum: 'yardim_dokuman',
    elleDevam: 'Stitch bağlantısı uzak (http); kimlik doğrulamayı masaüstü uygulamada yapıp elle devam et.' },
  { id: 'ga4', ad: 'Google Analytics 4', saglayicilar: ['claude'], desen: /analytics|ga4/i, tohum: 'yardim_dokuman',
    elleDevam: 'analytics MCP girdisini Claude yapılandırmasına ekle (servis hesabı dosyası env\'de).' },
  { id: 'sheets', ad: 'Google Sheets', saglayicilar: ['claude'], desen: /sheets?/i, tohum: 'yardim_dokuman',
    elleDevam: 'Sheets bağlayıcısını masaüstü Claude uygulamasında etkinleştir; headless eşdeğeri kanıtlı değil.' },
  { id: 'blender', ad: 'Blender', saglayicilar: ['codex'], desen: /blender/i, tohum: 'yardim_dokuman',
    elleDevam: 'Blender MCP\'si yalnız Codex yapılandırmasında; kalkan açıkken yüklenmez, masaüstünde elle devam et.' },
  { id: 'coolify', ad: 'Coolify', saglayicilar: ['claude', 'codex', 'agy'], desen: /coolify/i, tohum: 'yardim_dokuman',
    elleDevam: 'Coolify panelinden elle devam et.' },
];
