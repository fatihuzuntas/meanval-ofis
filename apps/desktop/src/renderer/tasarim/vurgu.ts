// Kurum vurgu rengini CSSOM ile atar (öznitelik yazılmaz; CSP uyumlu).
export function vurguRef(renk: string | null): (el: HTMLElement | null) => void {
  return (el) => {
    if (el === null) return;
    if (renk === null) el.style.removeProperty('--t-vurgu');
    else el.style.setProperty('--t-vurgu', renk);
  };
}
