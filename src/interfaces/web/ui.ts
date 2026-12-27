export type Child = Node | string | number | null | undefined | false;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] { const node = document.createElement(tag); for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false)
        continue;
    if (key === 'class')
        node.className = String(value);
    else if (key === 'text')
        node.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function')
        node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key === 'value' && ('value' in node))
        (node as HTMLInputElement).value = String(value);
    else if (key === 'checked' && node instanceof HTMLInputElement)
        node.checked = Boolean(value);
    else if (key === 'disabled' && ('disabled' in node))
        (node as HTMLButtonElement).disabled = Boolean(value);
    else
        node.setAttribute(key, value === true ? '' : String(value));
} for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false)
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
} return node; }
export const icons: Record<string, string> = { book: 'M4 4h6c2 0 2 2 2 2s0-2 2-2h6v15h-6c-2 0-2 1-2 1s0-1-2-1H4z M12 6v14', box: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10', tool: 'M14 3a6 6 0 0 0-7 7L2 15l1 5 5 1 5-5a6 6 0 0 0 8-7l-4 4-4-4 4-4z', journal: 'M5 3h15v18H5z M2 7h6 M2 12h6 M2 17h6 M11 8h5 M11 12h5', send: 'M3 3l18 9-18 9 4-9z M7 12h14', award: 'M12 3l3 3h4v5l2 3-4 3-1 4-4-2-4 2-1-4-4-3 2-3V6h4z', settings: 'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0', search: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12 M15 15l5 5', plus: 'M12 4v16 M4 12h16', arrow: 'M5 12h14 M13 6l6 6-6 6', back: 'M19 12H5 M11 6l-6 6 6 6', check: 'M4 12l5 5L20 6', x: 'M5 5l14 14 M19 5L5 19', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v6l4 2', download: 'M12 3v12 M6 9l6 6 6-6 M4 16v5h16v-5', upload: 'M12 16V4 M6 10l6-6 6 6 M4 17v4h16v-4', info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 10v7 M12 7v1', camera: 'M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0', play: 'M7 4l13 8-13 8z', pause: 'M7 4v16 M17 4v16', code: 'M8 5L2 12l6 7 M16 5l6 7-6 7 M14 3l-4 18', circuit: 'M3 7h5v10h8V7h5 M8 12h8 M5 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M23 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0', refresh: 'M20 8a8 8 0 0 0-14-3L3 8 M3 3v5h5 M4 16a8 8 0 0 0 14 3l3-3 M16 16h5v5', help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M9 8a3 3 0 0 1 6 1c0 2-3 2-3 5 M12 17v1', lock: 'M6 10V7a6 6 0 0 1 12 0v3 M4 10h16v11H4z M12 14v3', trash: 'M3 6h18 M9 6V3h6v3 M6 6v15h12V6 M10 10v7 M14 10v7' };
export function icon(name: string, size = 20): SVGSVGElement { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'icon'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', String(size)); svg.setAttribute('height', String(size)); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.65'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(svg.namespaceURI, 'path'); p.setAttribute('d', icons[name] ?? icons['info']!); svg.append(p); return svg; }
export function button(label: string, action: () => unknown, variant = 'secondary', symbol?: string): HTMLButtonElement { return el('button', { class: (variant.includes('nav-item') ? '' : 'btn ') + 'button ' + variant, type: 'button', onclick: () => { try {
        Promise.resolve(action()).catch(e => toast(e instanceof Error ? e.message : String(e), true));
    }
    catch (e) {
        toast(e instanceof Error ? e.message : String(e), true);
    } } }, symbol ? icon(symbol, 17) : null, label); }
export function badge(label: string, kind = 'neutral') { return el('span', { class: 'badge ' + kind }, label); }
export function statusBadge(status: string) { const labels: Record<string, string> = { SUFFICIENT: 'Ready to plan', MISSING: 'Missing parts', UNKNOWN: 'Needs review', INCOMPATIBLE: 'Incompatible' }; return badge(labels[status] ?? status, status.toLowerCase()); }
export function field(label: string, input: HTMLElement, help?: string) { return el('label', { class: 'field form-field' }, el('span', { class: 'field-label' }, label), input, help ? el('small', {}, help) : null); }
export function notice(title: string, message: string, kind = 'info') { return el('div', { class: 'notice ' + kind }, icon(kind === 'warning' ? 'info' : 'lock', 19), el('div', {}, el('strong', {}, title), el('p', {}, message))); }
export function empty(title: string, description: string, action?: HTMLElement) { return el('div', { class: 'empty' }, icon('circuit', 44), el('h2', {}, title), el('p', {}, description), action ?? null); }
export function date(value: string | null | undefined) { return value ? new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Not recorded'; }
export function toast(message: string, error = false) { const region = document.getElementById('toasts')!; const t: HTMLDivElement = el('div', { class: 'toast ' + (error ? 'error' : ''), role: error ? 'alert' : 'status' }, icon(error ? 'info' : 'check', 18), el('span', {}, message), button('Dismiss', () => t.remove(), 'text')); region.append(t); setTimeout(() => t.remove(), error ? 15000 : 5000); }
export function modal(title: string, body: HTMLElement, actions: HTMLElement[] = []): HTMLDialogElement { const d = el('dialog', { class: 'dialog', 'aria-label': title }); const x = button('Close', () => d.close(), 'icon-button', 'x'); x.setAttribute('aria-label', 'Close dialog'); d.append(el('div', { class: 'dialog-header modal-head' }, el('h2', {}, title), x), el('div', { class: 'dialog-body modal-body' }, body), el('div', { class: 'dialog-actions modal-foot' }, ...actions)); document.body.append(d); d.addEventListener('close', () => d.remove()); d.showModal(); return d; }
export function codeBlock(value: unknown) { return el('pre', { class: 'code' }, typeof value === 'string' ? value : JSON.stringify(value, null, 2)); }
export function table(headers: string[], rows: Child[][]) { return el('div', { class: 'table-scroll table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...headers.map(t => el('th', {}, t)))), el('tbody', {}, ...rows.map(row => el('tr', {}, ...row.map(c => el('td', {}, c))))))); }
export function picker(accept: string, onFile: (file: File) => unknown, label = 'Choose file') { const input = el('input', { type: 'file', accept, 'aria-label': label, class: 'file-input' }); input.addEventListener('change', () => { const f = input.files?.[0]; if (f)
    Promise.resolve(onFile(f)).catch(e => toast(e instanceof Error ? e.message : String(e), true)); input.value = ''; }); return input; }
