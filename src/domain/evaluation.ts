import { type Recipe, type Snapshot, type StockItem, type Alternative, type Requirement, type RequirementResult, type Allocation, type Evaluation, type Status, invariant } from './types.js';
import { type Rational, decimal, rational, convert, compare, add, sub, format, ZERO, compatible, scaled, baseUnit } from './quantities.js';
export interface Suitability {
    status: 'yes' | 'unknown' | 'no';
    reasons: string[];
}
export type Policy = (recipe: Recipe, item: StockItem, alternative: Alternative) => Suitability;
export interface EvaluationOptions {
    snapshotId?: string;
    now?: string;
    maxAgeHours?: number;
    batch?: number;
    maxSearch?: number;
    policy?: Policy;
}
/** Neutral matching. Tags and display labels never establish a rating. */
export function match(item: StockItem, a: Alternative): Suitability {
    if (item.kind !== a.kind)
        return { status: 'no', reasons: ['Component kind differs.'] };
    if (item.condition === 'damaged')
        return { status: 'no', reasons: ['Component is recorded damaged.'] };
    if (item.availability === 'installed' || item.availability === 'loaned')
        return { status: 'no', reasons: [`Component is ${item.availability}; producer must release it.`] };
    if (item.identity !== 'confirmed' || item.condition === 'unknown' || item.availability === 'unknown' || !item.quantity)
        return { status: 'unknown', reasons: ['Identity, usable condition, availability or quantity is unconfirmed.'] };
    let unknown = false;
    const reasons: string[] = [];
    for (const c of a.constraints) {
        const s = item.specifications[c.spec];
        if (!s || !s.confirmed) {
            unknown = true;
            reasons.push(`${c.spec} is unconfirmed.`);
            continue;
        }
        if (c.unit) {
            if (!s.unit || !compatible(s.unit, c.unit)) {
                reasons.push(`${c.spec} units do not establish compatibility.`);
                return { status: s.unit ? 'no' : 'unknown', reasons };
            }
            const cmp = compare(convert({ value: s.value, unit: s.unit }, c.unit), decimal(c.value));
            if ((c.op === 'eq' && cmp !== 0) || (c.op === 'gte' && cmp < 0) || (c.op === 'lte' && cmp > 0))
                return { status: 'no', reasons: [`${c.spec} violates ${c.op} ${c.value} ${c.unit}.`] };
        }
        else if (s.value !== c.value)
            return { status: 'no', reasons: [`${c.spec} does not match ${c.value}.`] };
    }
    return { status: unknown ? 'unknown' : 'yes', reasons };
}
interface Variant {
    alternativeId: string;
    items: StockItem[];
}
interface Line {
    req: Requirement;
    needed: {
        value: string;
        unit: string;
    };
    variants: Variant[];
    unknown: boolean;
    incompatible: boolean;
    complete: boolean;
    reason: string[];
    available: Rational;
}
interface Edge {
    to: number;
    reverse: number;
    capacity: Rational;
    initial: Rational;
}
/** Exact rational max-flow allows stock lots to split without a greedy false failure. */
function allocate(lines: Line[], choices: Variant[]): Allocation[] | null {
    const items = [...new Map(choices.flatMap(v => v.items).map(i => [i.id, i])).values()].sort((a, b) => a.id.localeCompare(b.id));
    const source = 0, stockStart = 1, reqStart = 1 + items.length, sink = reqStart + lines.length;
    const graph: Edge[][] = Array.from({ length: sink + 1 }, () => []);
    function edge(a: number, b: number, capacity: Rational) { const f: Edge = { to: b, reverse: graph[b]!.length, capacity, initial: capacity }; const r: Edge = { to: a, reverse: graph[a]!.length, capacity: ZERO, initial: ZERO }; graph[a]!.push(f); graph[b]!.push(r); return f; }
    items.forEach((i, j) => edge(source, stockStart + j, convert(i.quantity!, baseUnit(i.quantity!.unit))));
    const targets: Edge[] = [];
    const links: {
        item: StockItem;
        line: Line;
        alternativeId: string;
        edge: Edge;
    }[] = [];
    lines.forEach((l, j) => { const n = convert(l.needed, baseUnit(l.needed.unit)); targets.push(edge(reqStart + j, sink, n)); for (const i of choices[j]!.items) {
        const ix = items.findIndex(k => k.id === i.id);
        links.push({ item: i, line: l, alternativeId: choices[j]!.alternativeId, edge: edge(stockStart + ix, reqStart + j, n) });
    } });
    let rounds = 0;
    for (;;) {
        invariant(++rounds <= 20000, 'ALLOCATION_LIMIT', 'Allocation graph limit reached; reduce the selection.');
        const prev: (null | {
            node: number;
            edge: number;
        })[] = Array(graph.length).fill(null);
        const queue = [source];
        prev[source] = { node: -1, edge: -1 };
        for (let h = 0; h < queue.length && !prev[sink]; h++) {
            const u = queue[h]!;
            graph[u]!.forEach((e, j) => { if (!prev[e.to] && compare(e.capacity, ZERO) > 0) {
                prev[e.to] = { node: u, edge: j };
                queue.push(e.to);
            } });
        }
        if (!prev[sink])
            break;
        let amount: Rational | null = null;
        for (let v = sink; v !== source;) {
            const p = prev[v]!;
            const e = graph[p.node]![p.edge]!;
            if (!amount || compare(e.capacity, amount) < 0)
                amount = e.capacity;
            v = p.node;
        }
        for (let v = sink; v !== source;) {
            const p = prev[v]!;
            const e = graph[p.node]![p.edge]!;
            e.capacity = sub(e.capacity, amount!);
            const back = graph[e.to]![e.reverse]!;
            back.capacity = add(back.capacity, amount!);
            v = p.node;
        }
    }
    if (targets.some(e => compare(e.capacity, ZERO) > 0))
        return null;
    return links.filter(l => compare(sub(l.edge.initial, l.edge.capacity), ZERO) > 0).map(l => ({ requirementId: l.line.req.id, alternativeId: l.alternativeId, itemId: l.item.id, quantity: { value: format(convert({ value: format(sub(l.edge.initial, l.edge.capacity)), unit: baseUnit(l.line.needed.unit) }, l.line.needed.unit)), unit: l.line.needed.unit }, role: l.line.req.role }));
}
export function evaluate(recipe: Recipe, snapshot: Snapshot | null, options: EvaluationOptions = {}): Evaluation {
    const batch = options.batch ?? 1;
    invariant(Number.isInteger(batch) && batch >= 1 && batch <= 1000, 'BATCH_RANGE', 'Batch size must be 1..1000.');
    const now = options.now ?? new Date().toISOString();
    const maxAge = options.maxAgeHours ?? 168;
    const age = snapshot ? (Date.parse(now) - Date.parse(snapshot.observedAt)) / 3600000 : Infinity;
    const freshness = !snapshot ? 'absent' : age < -0.083333 ? 'future' : age > maxAge ? 'stale' : 'fresh';
    const warnings: string[] = [];
    if (freshness !== 'fresh')
        warnings.push(`Stock is ${freshness}; no current availability guarantee.`);
    if (snapshot?.provenance === 'synthetic' || recipe.provenance === 'synthetic')
        warnings.push('Synthetic fixture: not evidence of real possessions, circuit function or consumer integration.');
    if (recipe.review.state === 'draft')
        warnings.push('Recipe instructions and compatibility rules require owner review before assembly.');
    warnings.push('Snapshot evaluation does not reserve stock. Multiple individually sufficient recipes may compete for the same components.');
    const lines: Line[] = recipe.requirements.map(req => {
        const needed = scaled(req.quantity, req.role === 'tool' || req.role === 'borrowed' ? 1 : batch);
        const complete = !!snapshot && snapshot.coverage.state === 'complete' && req.alternatives.every(a => snapshot.coverage.kinds.includes(a.kind));
        let unknown = false, incompatible = false;
        const reason: string[] = [];
        const variants: Variant[] = [];
        const availableItems = new Map<string, StockItem>();
        for (const a of req.alternatives) {
            const yes: StockItem[] = [];
            for (const item of snapshot?.items ?? []) {
                if (item.kind !== a.kind)
                    continue;
                let result = match(item, a);
                if (result.status === 'yes' && item.quantity && !compatible(item.quantity.unit, req.quantity.unit))
                    result = { status: 'no', reasons: ['Stock quantity has an incompatible unit.'] };
                if (result.status === 'yes' && options.policy)
                    result = options.policy(recipe, item, a);
                if (result.status === 'unknown')
                    unknown = true;
                if (result.status === 'no')
                    incompatible = true;
                reason.push(...result.reasons.map(s => `${item.name}: ${s}`));
                if (result.status === 'yes') {
                    yes.push(item);
                    availableItems.set(item.id, item);
                }
            }
            yes.sort((a, b) => a.id.localeCompare(b.id));
            if (req.splitLots && yes.length)
                variants.push({ alternativeId: a.id, items: yes });
            else
                for (const item of yes)
                    if (compare(convert(item.quantity!, needed.unit), decimal(needed.value)) >= 0)
                        variants.push({ alternativeId: a.id, items: [item] });
        }
        const available = [...availableItems.values()].reduce((acc, i) => add(acc, convert(i.quantity!, needed.unit)), ZERO);
        return { req, needed, variants, unknown, incompatible, complete, reason: [...new Set(reason)].slice(0, 12), available };
    });
    const ordered = [...lines].sort((a, b) => a.variants.length - b.variants.length || a.req.id.localeCompare(b.req.id));
    let allocations: Allocation[] | null = null;
    let searchStates = 0;
    let exhausted = lines.some(l => l.variants.length > 128 || l.variants.some(v => v.items.length > 256));
    const limit = options.maxSearch ?? 2048;
    function search(index: number, choices: Variant[]): boolean {
        if (++searchStates > limit) {
            exhausted = true;
            return false;
        }
        if (index === ordered.length) {
            allocations = allocate(ordered, choices);
            return allocations !== null;
        }
        for (const v of ordered[index]!.variants) {
            if (search(index + 1, [...choices, v]))
                return true;
            if (exhausted)
                return false;
        }
        return false;
    }
    if (snapshot && !exhausted)
        search(0, []);
    let stockStatus: Status = allocations ? 'SUFFICIENT' : exhausted || !snapshot || lines.some(l => l.unknown || !l.complete) ? 'UNKNOWN' : lines.some(l => !l.variants.length && l.incompatible && compare(l.available, ZERO) === 0) ? 'INCOMPATIBLE' : 'MISSING';
    const requirements: RequirementResult[] = lines.map(l => { let status: Status = allocations ? 'SUFFICIENT' : l.unknown || !l.complete || !snapshot || exhausted ? 'UNKNOWN' : compare(l.available, decimal(l.needed.value)) < 0 ? (l.incompatible && compare(l.available, ZERO) === 0 ? 'INCOMPATIBLE' : 'MISSING') : 'MISSING'; if (freshness !== 'fresh')
        status = 'UNKNOWN'; const reasons = [...l.reason]; if (!allocations && compare(l.available, decimal(l.needed.value)) >= 0)
        reasons.push('Individually enough stock, but no proven joint allocation for all lines.'); if (!l.complete)
        reasons.push('Relevant coverage is partial; omission does not prove absence.'); if (exhausted)
        reasons.push('Alternative search bound reached. Narrow alternatives rather than assuming impossibility.'); return { id: l.req.id, label: l.req.label, status, needed: l.needed, available: { value: format(l.available), unit: l.needed.unit }, reasons, candidateIds: [...new Set(l.variants.flatMap(v => v.items.map(i => i.id)))] }; });
    const status = freshness !== 'fresh' || recipe.review.state !== 'reviewed' ? 'UNKNOWN' : stockStatus;
    return { format: 'electronic-recipes.evaluation', version: 1, recipeId: recipe.id, recipeRevision: recipe.revision, snapshotId: options.snapshotId ?? null, snapshotRevision: snapshot?.producer.revision ?? null, policy: recipe.policy, evaluator: '1.0.0', asOf: snapshot?.observedAt ?? null, evaluatedAt: now, status, requirements, allocations: allocations ?? [], freshness, review: recipe.review.state, stockStatus, electricalSuitability: recipe.policy === 'neutral.v1' ? 'not-applicable' : status === 'SUFFICIENT' && recipe.provenance !== 'synthetic' && snapshot?.provenance !== 'synthetic' ? 'confirmed-for-rules' : 'unverified', skillPrerequisites: 'not-assessed', functionalVerification: 'not-performed', reservation: 'unsupported', warnings, searchStates, batch };
}
/** Select a policy outside this neutral module; fixtures can supply a different domain. */
