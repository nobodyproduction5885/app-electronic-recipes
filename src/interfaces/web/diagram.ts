import type { Diagram } from '../../domain/types.js';
const ns = 'http://www.w3.org/2000/svg';
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, content?: string): SVGElementTagNameMap[K] { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs))
    e.setAttribute(k, String(v)); if (content)
    e.textContent = content; return e; }
export function diagramView(input: Diagram, options: {
    small?: boolean;
    editable?: boolean;
    onChange?: (d: Diagram) => void;
} = {}): SVGSVGElement {
    const d = structuredClone(input);
    const width = Math.max(850, ...d.components.map(c => c.x + 145)), height = Math.max(600, ...d.components.map(c => c.y + 100));
    const root = s('svg', { viewBox: `0 0 ${width} ${height}`, class: 'circuit-diagram' + (options.small ? ' small' : ''), role: 'img', 'aria-label': 'Illustrative component connections; not a circuit simulation' });
    const title = s('title', {}, 'Component layout and connections. A diagram is not electrical verification.');
    root.append(title);
    const gid = 'grid-' + crypto.randomUUID();
    const defs = s('defs');
    const pattern = s('pattern', { id: gid, width: 22, height: 22, patternUnits: 'userSpaceOnUse' });
    pattern.append(s('circle', { cx: 1, cy: 1, r: 1, fill: '#ccdad4' }));
    defs.append(pattern);
    root.append(defs, s('rect', { width, height, fill: `url(#${gid})` }));
    const wires = s('g', { class: 'diagram-wires' }), nodes = s('g');
    root.append(wires, nodes);
    const drawWires = () => { wires.replaceChildren(); for (const wire of d.connections) {
        const a = d.components.find(c => c.id === wire.from), b = d.components.find(c => c.id === wire.to);
        if (!a || !b)
            continue;
        const ymid = (a.y + b.y) / 2;
        const p = s('path', { d: `M ${a.x} ${a.y} C ${a.x} ${ymid}, ${b.x} ${ymid}, ${b.x} ${b.y}`, fill: 'none', stroke: wire.id === 'return' ? '#60756e' : '#258565', 'stroke-width': options.small ? 5 : 3.5 });
        p.append(s('title', {}, wire.label));
        wires.append(p);
    } };
    drawWires();
    for (const node of d.components) {
        const g = s('g', { transform: `translate(${node.x},${node.y})`, class: 'diagram-component', ...(options.editable ? { tabindex: 0, role: 'button', 'aria-label': `Move ${node.label} with arrow keys or drag` } : {}) });
        const rect = s('rect', { x: -61, y: -39, width: 122, height: 78, rx: 10, fill: '#fff', stroke: '#c7d5ce', 'stroke-width': 1.5 });
        g.append(rect);
        if (node.kind === 'resistor') {
            g.append(s('path', { d: 'M-43 0h12l6-12 10 24 10-24 10 24 10-24 10 24 6-12h12', fill: 'none', stroke: '#946744', 'stroke-width': 4, 'stroke-linejoin': 'round' }));
        }
        else if (node.kind === 'led') {
            g.append(s('path', { d: 'M-40 3h17 M-23-18v42L14 3z M15-18v42 M15 3h24 M9-23l13-12 M21-20l13-12', fill: 'none', stroke: '#ca6651', 'stroke-width': 3.5 }));
        }
        else if (node.kind === 'source') {
            g.append(s('path', { d: 'M-42 0h26 M-16-23v46 M-4-14v28 M8-23v46 M20-14v28 M20 0h23', stroke: '#3b5f73', 'stroke-width': 3 }), s('text', { x: -42, y: -13, fill: '#3b5f73', 'font-size': 18 }, '+'));
        }
        else if (node.kind === 'breadboard') {
            for (let row = 0; row < 4; row++)
                for (let col = 0; col < 10; col++)
                    g.append(s('circle', { cx: -43 + col * 9.5, cy: -16 + row * 11, r: 2, fill: '#8ca099' }));
        }
        else if (node.kind === 'microcontroller') {
            g.append(s('rect', { x: -28, y: -28, width: 56, height: 56, rx: 5, fill: '#354d45' }), s('text', { x: 0, y: 8, 'text-anchor': 'middle', 'font-size': 28, fill: '#c9e8d7' }, '?'));
        }
        else if (node.kind === 'wire') {
            g.append(s('path', { d: 'M-39 15c25-60 53 50 78-20 M-39 15v16 M39-5v-16', fill: 'none', stroke: '#c8a145', 'stroke-width': 5 }));
        }
        else {
            g.append(s('circle', { r: 21, fill: '#e8f0eb', stroke: '#6e9683', 'stroke-width': 2 }), s('text', { x: 0, y: 5, 'text-anchor': 'middle', 'font-size': 12, fill: '#27473b' }, node.kind.slice(0, 6)));
        }
        g.append(s('text', { x: 0, y: 59, 'text-anchor': 'middle', class: 'diagram-label' }, node.label.length > 28 ? node.label.slice(0, 27) + '…' : node.label));
        if (options.editable) {
            let dragging = false;
            const update = (x: number, y: number) => { node.x = Math.max(75, Math.min(width - 75, Math.round(x / 5) * 5)); node.y = Math.max(55, Math.min(height - 80, Math.round(y / 5) * 5)); g.setAttribute('transform', `translate(${node.x},${node.y})`); drawWires(); };
            g.addEventListener('pointerdown', e => { dragging = true; g.setPointerCapture(e.pointerId); e.preventDefault(); });
            g.addEventListener('pointermove', e => { if (!dragging)
                return; const matrix = root.getScreenCTM()?.inverse(); if (!matrix)
                return; const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix); update(p.x, p.y); });
            g.addEventListener('pointerup', () => { if (dragging) {
                dragging = false;
                options.onChange?.(structuredClone(d));
            } });
            g.addEventListener('keydown', e => { const dir: Record<string, [
                number,
                number
            ]> = { ArrowUp: [0, -10], ArrowDown: [0, 10], ArrowLeft: [-10, 0], ArrowRight: [10, 0] }; const delta = dir[e.key]; if (delta) {
                e.preventDefault();
                update(node.x + delta[0], node.y + delta[1]);
                options.onChange?.(structuredClone(d));
            } });
        }
        nodes.append(g);
    }
    return root;
}
