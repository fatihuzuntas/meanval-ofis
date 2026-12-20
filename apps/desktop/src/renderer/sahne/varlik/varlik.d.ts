// Vite `?inline` PNG içe aktarımları için tür bildirimi (renderer tsconfig `types: []`).
declare module '*.png?inline' {
  const s: string;
  export default s;
}
