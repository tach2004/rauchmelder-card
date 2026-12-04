namespace Rauchmelder {
  export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  export function button(text: string, action: () => void, cls = '', disabled = false) {
    const node = el('button', cls, text);
    node.type = 'button';
    node.disabled = disabled;
    node.addEventListener('click', action);
    return node;
  }

  const strokes = {
    shield: 'M12 2 3 6v6c0 5 3.7 8.4 9 11 5.3-2.6 9-6 9-11V6z M7.7 12l2.9 2.8 5.9-6.2',
    check: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M7 12l3.2 3.2L17 8.6',
    warning: 'M12 3 1.8 21h20.4z M12 9v5m0 3v.2',
    bell: 'M3 18h18c-3-2.8-3-5-3-8a6 6 0 0 0-12 0c0 3 0 5.2-3 8z M10 21a2.3 2.3 0 0 0 4 0 M12 4V2',
    battery: 'M2 7h17v10H2z M22 10v4 M5 10v4m3-4v4m3-4v4m3-4v4',
    signal: 'M2 9a16 16 0 0 1 20 0 M5.3 13a11 11 0 0 1 13.4 0 M8.7 16.5a5.7 5.7 0 0 1 6.6 0 M12 20h.01',
    clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
    calendar: 'M3 5h18v16H3z M7 3v4m10-4v4M3 10h18',
    temperature: 'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0z M12 7v10 M16 5h2m-2 4h2',
    humidity: 'M12 2c-2.5 4.2-7.5 9.4-7.5 13.3a7.5 7.5 0 0 0 15 0C19.5 11.4 14.5 6.2 12 2z M8 15a4 4 0 0 0 4 4',
    aqi: 'M2 7h12a3 3 0 1 0-3-3 M4 12h15a3 3 0 0 0 0-6 M2 17h11a3 3 0 1 1-3 3',
    eco2: 'M7 18h11a4 4 0 0 0 .6-8 6.8 6.8 0 0 0-12.8-.6A4.4 4.4 0 0 0 7 18z M9 13h.1m3 0h.1m3 0h.1',
    illuminance: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M20 4l-2 2M6 18l-2 2',
    plus: 'M12 3v18M3 12h18',
    detail: 'M14 3h7v7 M21 3l-9 9 M10 5H4v15h15v-6',
    chevron: 'm9 4 7 8-7 8',
    pulse: 'M1 13h5l3-8 4 15 3-11 2 4h5',
    volume: 'M3 9h4l6-5v16l-6-5H3z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14',
    refresh: 'M20 6v5h-5 M20 11a8 8 0 1 0-1 6',
    stop: 'M5 5h14v14H5z',
    settings: 'M3 6h7m4 0h7M3 12h12m4 0h2M3 18h3m4 0h11M10 3v6m5 0v6m-9 0v6',
    close: 'M5 5l14 14M19 5 5 19'
  };
  export type IconName = keyof typeof strokes;

  export function icon(name: IconName) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', strokes[name]);
    svg.append(path);
    return svg;
  }

  export function photo(src: string, cls: string, alt = '') {
    const img = el('img', cls);
    img.alt = alt;
    img.referrerPolicy = 'no-referrer';
    img.draggable = false;
    img.src = src;
    return img;
  }

  export function more(node: HTMLElement, id?: string) {
    if (id) node.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId: id }, bubbles: true, composed: true }));
  }

  export function colored(node: HTMLElement, status: Status) {
    if (node.dataset.status !== status) {
      node.style.setProperty('--status', info[status].color);
      node.dataset.status = status;
      node.classList.toggle('active-signal', ['smoke','fire','pre','burglar','test'].includes(status));
    }
    return node;
  }
}
