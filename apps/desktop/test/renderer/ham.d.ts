// Renderer testlerinde (Node tipi yok) kaynak dosyayı metin olarak okumak için dar bildirimler.
// HTML Vite `?raw` ile gelir; CSS'i vitest işlediği için (`?raw` boş döner) `node:fs` ile okunur.
declare module '*.html?raw' {
  const metin: string;
  export default metin;
}
declare module 'node:fs' {
  export function readFileSync(yol: string, kodlama: 'utf8'): string;
}
