// Vite `?raw` içe aktarımı: demo betiği (fixtures/demo/tanitim.jsonl) metin olarak gömülür.
declare module '*.jsonl?raw' {
  const metin: string;
  export default metin;
}
