import { invariant, type Recipe, type Snapshot, type Quantity, type Receipt, type ProgressionView, type Diagram } from './types.js';
import { validateQuantity, decimal, compare, ZERO } from './quantities.js';
export type Obj = Record<string, unknown>;
export function object(x: unknown, name = 'record'): Obj { invariant(x !== null && typeof x === 'object' && !Array.isArray(x), 'SCHEMA', `${name} must be an object.`); return x as Obj; }
export function closed(x: Obj, keys: string[], name = 'record'): void { for (const k of Object.keys(x))
    invariant(keys.includes(k), 'UNKNOWN_FIELD', `${name}.${k} is not supported.`); }
export function text(x: unknown, name: string, max = 4000, empty = false): string { invariant(typeof x === 'string' && x.length <= max && (empty || x.trim().length > 0), 'SCHEMA', `${name} must be ${empty ? 'a' : 'a nonempty'} string of at most ${max} characters.`); return x; }
export function id(x: unknown, name = 'id'): string { const s = text(x, name, 128); invariant(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(s), 'INVALID_ID', `${name} has unsupported characters.`); return s; }
export function integer(x: unknown, name: string, min = 0, max = 100000): number { invariant(typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max, 'SCHEMA', `${name} must be an integer ${min}..${max}.`); return x; }
export function choice<T extends string>(x: unknown, choices: readonly T[], name: string): T { invariant(typeof x === 'string' && (choices as readonly string[]).includes(x), 'SCHEMA', `${name} must be one of: ${choices.join(', ')}.`); return x as T; }
export function boolean(x: unknown, name: string): boolean { invariant(typeof x === 'boolean', 'SCHEMA', `${name} must be boolean.`); return x; }
export function array(x: unknown, name: string, max = 1000): unknown[] { invariant(Array.isArray(x) && x.length <= max, 'SCHEMA', `${name} must be an array with at most ${max} entries.`); return x; }
export function timestamp(x: unknown, name: string): string { const s = text(x, name, 40); invariant(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(s) && Number.isFinite(Date.parse(s)), 'SCHEMA', `${name} must be a valid RFC3339 timestamp.`); return s; }
export function quantity(x: unknown, name = 'quantity', positive = false): Quantity { const q = object(x, name); closed(q, ['value', 'unit'], name); const v = { value: text(q.value, `${name}.value`, 32), unit: text(q.unit, `${name}.unit`, 16) }; validateQuantity(v); if (positive)
    invariant(compare(decimal(v.value), ZERO) > 0, 'ZERO_REQUIREMENT', `${name} must be positive.`); return v; }
function unique(xs: string[], name: string) { invariant(new Set(xs).size === xs.length, 'DUPLICATE_ID', `${name} contains duplicate IDs.`); }
function strings(x: unknown, name: string, max = 40): string[] { return array(x, name, max).map(a => text(a, name, 200)); }
function url(x: unknown, name: string): string { const s = text(x, name, 2000); let u: URL; try {
    u = new URL(s);
}
catch {
    invariant(false, 'SCHEMA', `${name} must be an HTTPS URL.`);
} invariant(u!.protocol === 'https:' && !u!.username && !u!.password, 'SCHEMA', `${name} must be HTTPS without embedded credentials.`); return s; }
export function validateDiagram(x: unknown): Diagram {
    const d = object(x, 'diagram');
    closed(d, ['components', 'connections'], 'diagram');
    const components = array(d.components, 'components', 80).map(v => { const c = object(v); closed(c, ['id', 'label', 'kind', 'x', 'y']); return { id: id(c.id), label: text(c.label, 'label', 100), kind: text(c.kind, 'kind', 60), x: integer(c.x, 'x', 0, 1200), y: integer(c.y, 'y', 0, 800) }; });
    unique(components.map(c => c.id), 'components');
    const connections = array(d.connections, 'connections', 150).map(v => { const c = object(v); closed(c, ['id', 'from', 'to', 'label']); const from = id(c.from), to = id(c.to); invariant(from !== to && components.some(v => v.id === from) && components.some(v => v.id === to), 'DANGLING_CONNECTION', 'Connection endpoints must name different known components.'); return { id: id(c.id), from, to, label: text(c.label, 'label', 120, true) }; });
    unique(connections.map(c => c.id), 'connections');
    return { components, connections };
}
export function validateRecipe(value: unknown): Recipe {
    const r = object(value, 'recipe');
    closed(r, ['format', 'version', 'id', 'revision', 'title', 'summary', 'outcome', 'category', 'tags', 'minutes', 'difficulty', 'policy', 'review', 'provenance', 'safety', 'requirements', 'steps', 'outputs', 'yield', 'skillRefs', 'achievements', 'references', 'board', 'diagram'], 'recipe');
    invariant(r.format === 'electronic-recipes.recipe' && r.version === 1, 'UNSUPPORTED_VERSION', 'Expected electronic-recipes.recipe version 1.');
    id(r.id);
    integer(r.revision, 'revision', 1);
    text(r.title, 'title', 160);
    text(r.summary, 'summary', 1600);
    text(r.outcome, 'outcome', 1000);
    text(r.category, 'category', 100);
    strings(r.tags, 'tags');
    integer(r.minutes, 'minutes', 1, 100000);
    choice(r.difficulty, ['beginner', 'intermediate', 'advanced'], 'difficulty');
    choice(r.policy, ['electronics.v1', 'neutral.v1'], 'policy');
    choice(r.provenance, ['synthetic', 'owner-authored', 'ai-draft'], 'provenance');
    const rev = object(r.review, 'review');
    closed(rev, ['state', 'reviewer', 'reviewedAt', 'note'], 'review');
    choice(rev.state, ['draft', 'reviewed'], 'review.state');
    text(rev.reviewer, 'reviewer', 160, true);
    text(rev.note, 'review.note', 1000, true);
    if (rev.reviewedAt !== null)
        timestamp(rev.reviewedAt, 'reviewedAt');
    if (rev.state === 'reviewed')
        invariant(!!rev.reviewer && rev.reviewedAt !== null, 'REVIEW_REQUIRED', 'Reviewed recipes require reviewer and date.');
    invariant(!(r.provenance === 'ai-draft' && rev.state === 'reviewed'), 'REVIEW_REQUIRED', 'AI drafts must be copied to an owner-authored reviewed revision before use.');
    strings(r.safety, 'safety', 30);
    quantity(r.yield, 'yield', true);
    strings(r.skillRefs, 'skillRefs');
    const reqs = array(r.requirements, 'requirements', 40);
    invariant(reqs.length > 0, 'EMPTY_RECIPE', 'At least one requirement is required.');
    for (const v of reqs) {
        const q = object(v);
        closed(q, ['id', 'label', 'quantity', 'role', 'alternatives', 'splitLots']);
        id(q.id);
        text(q.label, 'requirement label', 200);
        quantity(q.quantity, 'requirement quantity', true);
        choice(q.role, ['consumable', 'tool', 'installed', 'borrowed'], 'role');
        boolean(q.splitLots, 'splitLots');
        const as = array(q.alternatives, 'alternatives', 8);
        invariant(as.length > 0, 'NO_ALTERNATIVE', 'Every requirement needs at least one alternative.');
        for (const v of as) {
            const a = object(v);
            closed(a, ['id', 'kind', 'constraints', 'label']);
            id(a.id);
            id(a.kind, 'kind');
            text(a.label, 'alternative label', 200);
            for (const v of array(a.constraints, 'constraints', 20)) {
                const c = object(v);
                closed(c, ['spec', 'op', 'value', 'unit']);
                id(c.spec, 'spec');
                choice(c.op, ['eq', 'gte', 'lte'], 'operator');
                text(c.value, 'constraint value', 120);
                if (c.unit !== undefined)
                    quantity({ value: c.value, unit: c.unit }, 'constraint');
                else
                    invariant(c.op === 'eq', 'UNITLESS_RANGE', 'Numeric range constraints require a unit.');
            }
        }
        unique(as.map(a => id(object(a).id)), 'alternatives');
    }
    unique(reqs.map(v => id(object(v).id)), 'requirements');
    const steps = array(r.steps, 'steps', 100);
    invariant(steps.length > 0, 'NO_STEPS', 'A recipe needs instructions.');
    const seen = new Set<string>();
    for (const v of steps) {
        const s = object(v);
        closed(s, ['id', 'title', 'instruction', 'requiresEvidence', 'prerequisites']);
        const sid = id(s.id);
        invariant(!seen.has(sid), 'DUPLICATE_ID', 'Repeated step ID.');
        text(s.title, 'step title', 200);
        text(s.instruction, 'instruction');
        boolean(s.requiresEvidence, 'requiresEvidence');
        for (const dep of strings(s.prerequisites, 'prerequisites'))
            invariant(seen.has(dep), 'INVALID_PREREQUISITE', 'Prerequisites must reference preceding steps.');
        seen.add(sid);
    }
    for (const v of array(r.outputs, 'outputs', 40)) {
        const o = object(v);
        closed(o, ['label', 'quantity', 'role']);
        text(o.label, 'output label', 200);
        quantity(o.quantity, 'output quantity');
        choice(o.role, ['output', 'byproduct', 'recoverable'], 'output role');
    }
    const achievements = array(r.achievements, 'achievements', 20);
    for (const v of achievements) {
        const a = object(v);
        closed(a, ['id', 'title', 'ruleRevision']);
        id(a.id);
        text(a.title, 'achievement title', 160);
        id(a.ruleRevision, 'ruleRevision');
    }
    unique(achievements.map(v => id(object(v).id)), 'achievements');
    for (const v of array(r.references, 'references', 30)) {
        const a = object(v);
        closed(a, ['title', 'url']);
        text(a.title, 'reference title', 200);
        url(a.url, 'reference URL');
    }
    if (r.board !== undefined) {
        const b = object(r.board, 'board');
        closed(b, ['manufacturer', 'model', 'revision', 'datasheet', 'confirmed']);
        text(b.manufacturer, 'manufacturer', 160);
        text(b.model, 'model', 160);
        text(b.revision, 'board revision', 100);
        url(b.datasheet, 'datasheet');
        boolean(b.confirmed, 'board.confirmed');
    }
    validateDiagram(r.diagram);
    return structuredClone(r) as unknown as Recipe;
}
export function validateSnapshot(value: unknown): Snapshot {
    const s = object(value, 'snapshot');
    closed(s, ['format', 'version', 'producer', 'observedAt', 'exportedAt', 'coverage', 'items', 'provenance'], 'snapshot');
    invariant(s.format === 'electronic-recipes.inventory-projection' && s.version === 1, 'UNSUPPORTED_VERSION', 'Use the documented candidate inventory projection v1; unknown producer contracts require an explicit adapter.');
    const p = object(s.producer);
    closed(p, ['id', 'revision', 'contract']);
    id(p.id, 'producer.id');
    id(p.revision, 'producer.revision');
    id(p.contract, 'producer.contract');
    timestamp(s.observedAt, 'observedAt');
    timestamp(s.exportedAt, 'exportedAt');
    invariant(Date.parse(String(s.exportedAt)) >= Date.parse(String(s.observedAt)), 'TIME_ORDER', 'Export cannot precede observation.');
    choice(s.provenance, ['synthetic', 'owner-export'], 'provenance');
    const c = object(s.coverage);
    closed(c, ['state', 'kinds']);
    choice(c.state, ['partial', 'complete'], 'coverage.state');
    const kinds = strings(c.kinds, 'coverage.kinds', 100);
    unique(kinds, 'coverage kinds');
    if (c.state === 'complete')
        invariant(kinds.length > 0, 'COVERAGE_SCOPE', 'Complete coverage requires explicit component kinds.');
    const items = array(s.items, 'items', 5000);
    for (const v of items) {
        const i = object(v);
        closed(i, ['id', 'name', 'kind', 'quantity', 'condition', 'identity', 'availability', 'specifications', 'tags', 'location']);
        id(i.id, 'item.id');
        text(i.name, 'name', 200);
        id(i.kind, 'kind');
        if (i.quantity !== null)
            quantity(i.quantity);
        choice(i.condition, ['usable', 'unknown', 'damaged'], 'condition');
        choice(i.identity, ['confirmed', 'unconfirmed'], 'identity');
        choice(i.availability, ['available', 'installed', 'loaned', 'unknown'], 'availability');
        strings(i.tags, 'tags');
        if (i.location !== undefined)
            text(i.location, 'location', 200, true);
        const specs = object(i.specifications);
        invariant(Object.keys(specs).length <= 50, 'SPEC_LIMIT', 'Too many specifications.');
        for (const [k, v] of Object.entries(specs)) {
            id(k, 'spec');
            const sp = object(v);
            closed(sp, ['value', 'unit', 'confirmed', 'source']);
            text(sp.value, 'spec value', 200);
            boolean(sp.confirmed, 'spec confirmed');
            if (sp.unit !== undefined)
                quantity({ value: sp.value, unit: sp.unit });
            if (sp.source !== undefined)
                text(sp.source, 'spec source', 500);
        }
    }
    unique(items.map(v => id(object(v).id)), 'stock');
    return structuredClone(s) as unknown as Snapshot;
}
export function validateReceipt(value: unknown): Receipt {
    const r = object(value, 'receipt');
    closed(r, ['format', 'version', 'id', 'eventId', 'payloadHash', 'channel', 'subject', 'sourceRevision', 'receiverId', 'receiverRevision', 'status', 'occurredAt', 'note']);
    invariant(r.format === 'electronic-recipes.exchange-receipt' && r.version === 1, 'UNSUPPORTED_VERSION', 'Expected exchange receipt v1.');
    for (const k of ['id', 'eventId', 'subject', 'receiverId', 'receiverRevision'])
        id(r[k], k);
    invariant(typeof r.payloadHash === 'string' && /^[a-f0-9]{64}$/.test(r.payloadHash), 'INVALID_HASH', 'Receipt requires a lowercase SHA-256 payload hash.');
    choice(r.channel, ['inventory', 'progression'], 'channel');
    choice(r.status, ['accepted', 'rejected'], 'status');
    integer(r.sourceRevision, 'sourceRevision', 1);
    timestamp(r.occurredAt, 'occurredAt');
    text(r.note, 'note', 1000, true);
    return structuredClone(r) as unknown as Receipt;
}
export function validateProgress(value: unknown): ProgressionView {
    const r = object(value, 'progression');
    closed(r, ['format', 'version', 'producer', 'revision', 'subject', 'observedAt', 'awards']);
    invariant(r.format === 'electronic-recipes.progression-projection' && r.version === 1, 'UNSUPPORTED_VERSION', 'Expected progression projection v1.');
    id(r.producer);
    id(r.revision);
    id(r.subject);
    timestamp(r.observedAt, 'observedAt');
    const awards = array(r.awards, 'awards', 2000);
    for (const v of awards) {
        const a = object(v);
        closed(a, ['id', 'title', 'ruleRevision', 'status', 'sourceEventId']);
        id(a.id);
        text(a.title, 'title', 160);
        id(a.ruleRevision);
        id(a.sourceEventId);
        choice(a.status, ['earned', 'revoked'], 'award status');
    }
    unique(awards.map(v => id(object(v).id)), 'awards');
    return structuredClone(r) as unknown as ProgressionView;
}
