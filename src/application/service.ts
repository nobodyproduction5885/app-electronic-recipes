import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Store, hash } from '../adapters/store.js';
import { storeImage, sanitizeImage, mediaLimits } from '../adapters/media.js';
import { parseJson, stableJson } from '../domain/json.js';
import { validateRecipe, validateSnapshot, validateReceipt, validateProgress, validateDiagram, object, closed, text, id, integer, choice, array, quantity, boolean, type Obj } from '../domain/validation.js';
import { evaluate } from '../domain/evaluation.js';
import { electronicsPolicy } from '../policies/electronics.js';
import { convert, compare, add, ZERO, format, unitCatalog } from '../domain/quantities.js';
import { AppError, invariant, type Recipe, type Snapshot, type Project, type Evaluation, type OutboxRecord, type Receipt, type ProgressionView, type Evidence, type Quantity } from '../domain/types.js';
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const uuid = () => randomUUID();
const now = () => new Date().toISOString();
class Preview extends Error {
    constructor(public result: unknown) { super('preview'); }
}
export interface CommandOptions {
    key?: string;
    dryRun?: boolean;
}
export const CAPABILITIES = [
    ['recipe.validate', 'Validate closed, data-only recipe v1'], ['recipe.import', 'Import immutable recipe revisions'], ['recipe.search', 'Search and filter local recipes'], ['recipe.export', 'Export the exact local recipe revision'],
    ['inventory.import', 'Import candidate source-pinned inventory projections'], ['availability.evaluate', 'Evaluate quantities, compatibility and alternative allocations'], ['availability.set', 'Evaluate selected recipes jointly'],
    ['project.plan', 'Retain a recipe/snapshot-bound project'], ['project.start', 'Start a reviewed session, without reserving stock'], ['project.record', 'Append step, issue, measurement or part observations'], ['project.complete', 'Record a reviewed result and prepare separate outboxes'], ['project.correct', 'Append a correction and optional supersession requests'], ['project.disassemble', 'Record disassembly and a pending inventory request'],
    ['evidence.attach', 'Attach bounded metadata-minimized PNG/JPEG evidence'], ['outbox.export', 'Export stable reviewed inventory/progression requests'], ['receipt.import', 'Import a source-bound reported receipt; not independent authentication'], ['progression.import', 'Import a person-scoped earned-state projection'], ['backup.restore', 'Verify and restore a consistent backup into a new profile']
].map(([id, description]) => ({ id, description, maturity: 'implemented', evidenceClass: 'source-and-automated-tests', liveIntegration: 'not-qualified' }));
export class Service {
    constructor(public store: Store) { }
    execute(operation: string, value: unknown = {}, options: CommandOptions = {}): unknown {
        const input = object(value, 'input');
        const readonly = ['state', 'capabilities', 'doctor', 'recipe.validate', 'recipe.search', 'recipe.get', 'recipe.export', 'inventory.get', 'availability.evaluate', 'availability.set', 'project.get', 'project.history', 'project.actual-template', 'outbox.list', 'outbox.get', 'progression.get', 'activity.catalog'];
        if (readonly.includes(operation))
            return this.dispatch(operation, input, false);
        if (options.dryRun) {
            try {
                this.store.transaction(() => { const result = this.dispatch(operation, input, true); throw new Preview(result); });
            }
            catch (e) {
                if (e instanceof Preview)
                    return { preview: true, operation, result: e.result };
                throw e;
            }
        }
        return this.store.mutate(options.key ?? '', { operation, input }, () => this.dispatch(operation, input, false));
    }
    private dispatch(operation: string, i: Obj, preview: boolean): unknown {
        switch (operation) {
            case 'capabilities': return { format: 'electronic-recipes.capabilities', version: 1, coverage: 'partial', capabilities: CAPABILITIES, notSupported: ['stock-reservation', 'stock-commit', 'award-issuance', 'serial', 'firmware-flashing', 'circuit-simulation'], organizationContract: 'candidate; not an adopted shared standard' };
            case 'doctor': return { format: 'electronic-recipes.doctor', version: 1, node: process.version, platform: process.platform, sqlite: this.store.db.prepare('select sqlite_version() as version').get()?.['version'], integrity: this.store.db.prepare('PRAGMA quick_check').get(), profile: path.basename(this.store.root), runtimeDependencies: [], deviceAccess: 'not-implemented', nativeAcceptance: 'NOT_RUN', mediaLimits };
            case 'state': return this.state();
            case 'recipe.validate':
                closed(i, ['recipe']);
                return { valid: true, recipe: validateRecipe(i['recipe']) };
            case 'recipe.import': {
                closed(i, ['recipe', 'raw']);
                const recipe = validateRecipe(i['raw'] !== undefined ? parseJson(text(i['raw'], 'raw', 2 * 1024 * 1024)) : i['recipe']);
                return this.importRecipe(recipe);
            }
            case 'recipe.review': return this.reviewRecipe(i);
            case 'recipe.search': {
                closed(i, ['query', 'category']);
                const q = i['query'] === undefined ? '' : text(i['query'], 'query', 200, true).toLowerCase();
                const category = i['category'] === undefined ? '' : text(i['category'], 'category', 100, true);
                return this.recipes().filter(r => (!category || r.category === category) && [r.title, r.summary, ...r.tags].join(' ').toLowerCase().includes(q));
            }
            case 'recipe.get':
            case 'recipe.export':
                closed(i, ['id', 'revision']);
                return this.recipe(id(i['id']), i['revision'] === undefined ? undefined : integer(i['revision'], 'revision', 1));
            case 'inventory.import': return this.importSnapshot(i);
            case 'inventory.select': {
                closed(i, ['id']);
                const sid = id(i['id']);
                invariant(this.store.get('snapshots', sid), 'SNAPSHOT_NOT_FOUND', 'Snapshot not found.', 3);
                this.store.setMeta('currentSnapshot', sid);
                return { snapshotId: sid, historicalProjects: 'unchanged' };
            }
            case 'inventory.get': {
                closed(i, ['id']);
                const key = i['id'] === undefined ? this.store.meta('currentSnapshot') : id(i['id']);
                return key ? this.store.get<Snapshot>('snapshots', key) : null;
            }
            case 'availability.evaluate': {
                closed(i, ['recipeId', 'snapshotId', 'batch', 'maxAgeHours']);
                return this.availability(id(i['recipeId']), i['snapshotId'] === undefined ? undefined : id(i['snapshotId']), i['batch'] === undefined ? 1 : integer(i['batch'], 'batch', 1, 1000), i['maxAgeHours'] === undefined ? 168 : integer(i['maxAgeHours'], 'maxAgeHours', 1, 8760));
            }
            case 'availability.set': return this.evaluateSet(i);
            case 'project.plan': return this.plan(i);
            case 'project.actual-template': {
                closed(i, ['id']);
                const p = this.project(id(i['id']));
                const parts = new Map<string, {
                    itemId: string;
                    quantity: Quantity;
                    disposition: string;
                }>();
                for (const a of p.evaluation.allocations) {
                    const disposition = a.role === 'consumable' ? 'used' : a.role === 'tool' || a.role === 'borrowed' ? 'returned' : 'installed';
                    const key = a.itemId + ':' + disposition;
                    const previous = parts.get(key);
                    if (previous)
                        previous.quantity.value = format(add(convert(previous.quantity, previous.quantity.unit), convert(a.quantity, previous.quantity.unit)));
                    else
                        parts.set(key, { itemId: a.itemId, quantity: { ...a.quantity }, disposition });
                }
                return { parts: [...parts.values()], warning: 'Review actual physical usage. This proposal never commits stock.' };
            }
            case 'project.get':
                closed(i, ['id']);
                return this.project(id(i['id']));
            case 'project.history': {
                closed(i, ['id']);
                const p = this.project(id(i['id']));
                return this.store.db.prepare('SELECT body FROM events WHERE project_id=? ORDER BY revision').all(p.id).map(r => JSON.parse(String(r['body'])));
            }
            case 'project.start':
            case 'project.pause':
            case 'project.resume':
            case 'project.cancel': return this.transition(operation, i);
            case 'project.record': return this.record(i);
            case 'project.layout': return this.layout(i);
            case 'project.complete': return this.complete(i);
            case 'project.correct': return this.correct(i);
            case 'project.disassemble': return this.disassemble(i);
            case 'evidence.attach': return this.attach(i, preview);
            case 'outbox.list': return this.store.list<OutboxRecord>('outbox');
            case 'outbox.get':
                closed(i, ['id']);
                return this.outbox(id(i['id']));
            case 'outbox.export': {
                closed(i, ['id']);
                const row = this.outbox(id(i['id']));
                if (row.status === 'pending') {
                    row.status = 'exported';
                    row.exportedAt = now();
                    this.saveOutbox(row);
                }
                return this.exportEnvelope(row);
            }
            case 'receipt.import': return this.importReceipt(i);
            case 'progression.import': return this.importProgress(i);
            case 'progression.get': {
                closed(i, ['subject']);
                return this.progress(id(i['subject'], 'subject'));
            }
            case 'activity.catalog': return { format: 'electronic-recipes.activity-catalog', version: 1, producer: 'app-electronic-recipes', revision: '0.1.0', state: 'candidates-for-admission', activities: this.recipes().map(r => ({ recipeId: r.id, recipeRevision: r.revision, title: r.title, skillRefs: r.skillRefs, opportunities: r.achievements.map(a => ({ ...a, iconRef: 'builtin:circuit', admission: 'not-established' })) })), awardingAuthority: 'app-skill-progression', icons: { 'builtin:circuit': { kind: 'product-rendered-symbol', alt: 'Circuit activity', license: 'product-owned' } }, mastery: 'opaque references only; no copied Passport database' };
            case 'demo.load': return this.loadDemo(i);
            default: throw new AppError('UNSUPPORTED_OPERATION', `Unsupported operation: ${operation}`);
        }
    }
    recipes(): Recipe[] { return this.store.db.prepare('SELECT r.body FROM recipes r JOIN (SELECT id,MAX(revision) revision FROM recipes GROUP BY id) x USING(id,revision) ORDER BY r.id').all().map(r => JSON.parse(String(r['body'])) as Recipe); }
    recipe(rid: string, revision?: number): Recipe { const row = revision === undefined ? this.store.db.prepare('SELECT body FROM recipes WHERE id=? ORDER BY revision DESC LIMIT 1').get(rid) : this.store.db.prepare('SELECT body FROM recipes WHERE id=? AND revision=?').get(rid, revision); invariant(row, 'RECIPE_NOT_FOUND', 'Recipe not found in this profile.', 3); return JSON.parse(String(row['body'])) as Recipe; }
    project(pid: string): Project { const p = this.store.get<Project>('projects', pid); invariant(p, 'PROJECT_NOT_FOUND', 'Project not found.', 3); return p; }
    outbox(oid: string): OutboxRecord { const o = this.store.get<OutboxRecord>('outbox', oid); invariant(o, 'EVENT_NOT_FOUND', 'Outbox event not found.', 3); return o; }
    progress(subject: string): ProgressionView | null { const r = this.store.db.prepare("SELECT body FROM progress WHERE subject=? ORDER BY json_extract(body,'$.observedAt') DESC,imported_at DESC,rowid DESC LIMIT 1").get(subject); return r ? JSON.parse(String(r['body'])) as ProgressionView : null; }
    private currentSnapshot(key?: string): {
        snapshot: Snapshot | null;
        snapshotId: string | null;
    } { const snapshotId = key ?? this.store.meta('currentSnapshot'); return { snapshot: snapshotId ? this.store.get<Snapshot>('snapshots', snapshotId) : null, snapshotId }; }
    private importRecipe(r: Recipe) { const digest = hash(stableJson(r)); const old = this.store.db.prepare('SELECT hash FROM recipes WHERE id=? AND revision=?').get(r.id, r.revision); if (old) {
        invariant(old['hash'] === digest, 'REVISION_CONFLICT', 'The same recipe revision already has different content. Import a new revision.', 4);
        return { recipe: r, noOp: true };
    } this.store.db.prepare('INSERT INTO recipes VALUES (?,?,?,?,?)').run(r.id, r.revision, JSON.stringify(r), digest, now()); return { recipe: r, noOp: false }; }
    private reviewRecipe(i: Obj) { closed(i, ['id', 'expectedRevision', 'reviewer', 'note']); const r = this.recipe(id(i['id'])); invariant(r.revision === integer(i['expectedRevision'], 'expectedRevision', 1), 'REVISION_CONFLICT', 'Recipe changed. Reload before reviewing.', 4); const next: Recipe = { ...r, revision: r.revision + 1, provenance: r.provenance === 'ai-draft' ? 'owner-authored' : r.provenance, review: { state: 'reviewed', reviewer: text(i['reviewer'], 'reviewer', 160), reviewedAt: now(), note: text(i['note'], 'review note', 1000) } }; return this.importRecipe(validateRecipe(next)); }
    private importSnapshot(i: Obj) {
        closed(i, ['snapshot', 'raw', 'setCurrent']);
        const raw = i['raw'] !== undefined ? text(i['raw'], 'raw', 2 * 1024 * 1024) : stableJson(i['snapshot']);
        const s = validateSnapshot(parseJson(raw));
        const sid = hash(raw);
        const old = this.store.db.prepare('SELECT id FROM snapshots WHERE producer=? AND revision=?').get(s.producer.id, s.producer.revision);
        if (old)
            invariant(old['id'] === sid, 'REVISION_CONFLICT', 'Producer revision reused with changed bytes. Preserve the old record and request a new producer revision.', 4);
        else
            this.store.db.prepare('INSERT INTO snapshots VALUES (?,?,?,?,?,?)').run(sid, s.producer.id, s.producer.revision, JSON.stringify(s), raw, now());
        const current = this.currentSnapshot().snapshot;
        const autoCurrent = !current || (current.producer.id === s.producer.id && Date.parse(s.observedAt) >= Date.parse(current.observedAt));
        if (i['setCurrent'] !== undefined)
            boolean(i['setCurrent'], 'setCurrent');
        if (i['setCurrent'] === true || (i['setCurrent'] !== false && autoCurrent))
            this.store.setMeta('currentSnapshot', sid);
        return { snapshotId: sid, snapshot: s, noOp: !!old, current: this.store.meta('currentSnapshot') === sid, authenticity: 'reported provenance; no digital signature verified', integration: 'candidate adapter; real Inventory Manager round-trip not qualified' };
    }
    availability(recipeId: string, snapshotId?: string, batch = 1, maxAgeHours = 168) { const r = this.recipe(recipeId); const source = this.currentSnapshot(snapshotId); if (snapshotId)
        invariant(source.snapshot, 'SNAPSHOT_NOT_FOUND', 'Snapshot not found.', 3); return evaluate(r, source.snapshot, { snapshotId: source.snapshotId ?? undefined, batch, maxAgeHours, policy: r.policy === 'electronics.v1' ? electronicsPolicy : undefined }); }
    private evaluateSet(i: Obj) { closed(i, ['recipeIds', 'snapshotId']); const ids = array(i['recipeIds'], 'recipeIds', 10).map(v => id(v)); invariant(ids.length > 0 && new Set(ids).size === ids.length, 'RECIPE_SET', 'Select distinct recipe IDs.'); const rs = ids.map(v => this.recipe(v)); invariant(rs.reduce((n, r) => n + r.requirements.length, 0) <= 40, 'REQUIREMENT_LIMIT', 'Joint evaluation supports up to 40 requirements.'); const first = rs[0]!; const combined: Recipe = { ...first, id: 'joint-selection', title: 'Joint recipe selection', requirements: rs.flatMap((r, j) => r.requirements.map(q => ({ ...q, id: `r${j}:${q.id}`, label: `${r.title} / ${q.label}` }))), review: rs.some(r => r.review.state === 'draft') ? { state: 'draft', reviewer: '', reviewedAt: null, note: 'One or more recipes need review.' } : first.review }; const source = this.currentSnapshot(i['snapshotId'] === undefined ? undefined : id(i['snapshotId'])); return { recipeRefs: rs.map(r => ({ id: r.id, revision: r.revision })), evaluation: evaluate(combined, source.snapshot, { snapshotId: source.snapshotId ?? undefined, policy: rs.some(r => r.policy === 'electronics.v1') ? electronicsPolicy : undefined }), note: 'Joint allocation is a plan, not an inventory reservation.' }; }
    private state() { const recipes = this.recipes(), projects = this.store.list<Project>('projects'), source = this.currentSnapshot(); return { app: { name: 'Electronic Recipes', version: '0.1.0', edition: 'offline-native-web', profile: path.basename(this.store.root), demo: this.store.meta('demo') === 'true', storage: 'SQLite', runtime: 'local-only' }, recipes: recipes.map(r => ({ recipe: r, evaluation: evaluate(r, source.snapshot, { snapshotId: source.snapshotId ?? undefined, policy: r.policy === 'electronics.v1' ? electronicsPolicy : undefined }) })), snapshot: source.snapshot, snapshotId: source.snapshotId, snapshots: this.store.db.prepare('SELECT id,producer,revision,created_at FROM snapshots ORDER BY rowid DESC LIMIT 30').all(), projects, outbox: this.store.list<OutboxRecord>('outbox'), progression: this.store.list<ProgressionView>('progress', 100), evidence: this.store.list<Evidence>('evidence'), capabilities: CAPABILITIES, units: unitCatalog, limits: mediaLimits, integration: { inventory: 'candidate JSON file adapter; no live stock guarantee', progression: 'file outbox and reported receipts; no awards issued here', hardware: 'not tested; no serial/USB access' } }; }
    private expect(p: Project, i: Obj) { invariant(p.revision === integer(i['expectedRevision'], 'expectedRevision', 1), 'REVISION_CONFLICT', 'This project changed. Reload it and review the latest version.', 4); }
    private saveProject(p: Project, kind: string, details: unknown, initial = false): string {
        if (!initial) {
            const previous = p.revision;
            p.revision++;
            p.updatedAt = now();
            const updated = this.store.db.prepare('UPDATE projects SET revision=?,body=? WHERE id=? AND revision=?').run(p.revision, JSON.stringify(p), p.id, previous);
            invariant(Number(updated.changes) === 1, 'REVISION_CONFLICT', 'Concurrent project update; reload.', 4);
        }
        else
            this.store.db.prepare('INSERT INTO projects VALUES (?,?,?)').run(p.id, p.revision, JSON.stringify(p));
        const eventId = uuid();
        const event = { id: eventId, projectId: p.id, revision: p.revision, kind, at: now(), details, after: p };
        this.store.db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?)').run(eventId, p.id, p.revision, kind, JSON.stringify(event), event.at);
        return eventId;
    }
    private plan(i: Obj) { closed(i, ['recipeId', 'snapshotId', 'title', 'performer', 'batch']); const recipe = this.recipe(id(i['recipeId'])); const source = this.currentSnapshot(i['snapshotId'] === undefined ? undefined : id(i['snapshotId'])); const batch = i['batch'] === undefined ? 1 : integer(i['batch'], 'batch', 1, 1000); const evaluation = evaluate(recipe, source.snapshot, { snapshotId: source.snapshotId ?? undefined, batch, policy: recipe.policy === 'electronics.v1' ? electronicsPolicy : undefined }); const time = now(); const p: Project = { id: uuid(), revision: 1, title: i['title'] === undefined ? recipe.title : text(i['title'], 'title', 160), performer: id(i['performer'], 'performer'), state: 'planned', recipe, snapshot: source.snapshot, snapshotId: source.snapshotId, evaluation, createdAt: time, updatedAt: time, stepResults: {}, notes: [], actualParts: [], evidenceIds: [], outcome: 'not-tested', diagram: structuredClone(recipe.diagram) }; this.saveProject(p, 'planned', { reservation: 'unsupported' }, true); this.store.db.prepare('INSERT INTO evaluations VALUES (?,?,?)').run(uuid(), JSON.stringify(evaluation), time); return { project: p, inventoryMutation: 'not-performed', progression: 'not-submitted' }; }
    private transition(operation: string, i: Obj) {
        closed(i, ['id', 'expectedRevision']);
        const p = this.project(id(i['id']));
        this.expect(p, i);
        const allowed: Record<string, Project['state'][]> = { 'project.start': ['planned'], 'project.pause': ['active'], 'project.resume': ['paused'], 'project.cancel': ['planned', 'active', 'paused'] };
        invariant(allowed[operation]!.includes(p.state), 'INVALID_TRANSITION', `Cannot ${operation.split('.')[1]} a ${p.state} project.`, 3);
        if (operation === 'project.start' || operation === 'project.resume') {
            invariant(p.snapshotId === this.store.meta('currentSnapshot'), 'STALE_PLAN', 'Stock projection changed. Create a new plan; the old plan remains preserved.', 4);
            const fresh = evaluate(p.recipe, p.snapshot, { snapshotId: p.snapshotId ?? undefined, batch: p.evaluation.batch, policy: p.recipe.policy === 'electronics.v1' ? electronicsPolicy : undefined });
            invariant(fresh.status === 'SUFFICIENT', 'REQUIREMENTS_BLOCKED', 'Review recipe and resolve missing, stale, uncertain or incompatible components before starting.', 3);
            invariant(this.store.meta('demo') === 'true' || (p.recipe.provenance !== 'synthetic' && p.snapshot?.provenance !== 'synthetic'), 'SYNTHETIC_ONLY', 'Synthetic recipes/stock can be started only in an explicit demo profile.', 3);
            const deliveries = this.store.list<OutboxRecord>('outbox');
            const peers = this.store.list<Project>('projects').filter(x => { if (x.id === p.id || x.snapshot?.producer.id !== p.snapshot?.producer.id)
                return false; if (['active', 'paused'].includes(x.state))
                return true; if (!['completed', 'disassembled'].includes(x.state))
                return false; const requests = deliveries.filter(o => o.projectId === x.id && o.channel === 'inventory'); const reconciled = requests.length > 0 && requests.every(o => o.status === 'acknowledged') && x.snapshot?.producer.revision !== p.snapshot?.producer.revision; return !reconciled; });
            for (const item of p.snapshot?.items ?? []) {
                if (!item.quantity)
                    continue;
                const used = [p, ...peers].flatMap(x => (['completed', 'disassembled'].includes(x.state) && x.actualParts.length ? x.actualParts.filter(a => a.disposition !== 'returned') : x.evaluation.allocations).map(a => ({ itemId: a.itemId, quantity: a.quantity }))).filter(x => x.itemId === item.id).reduce((n, a) => add(n, convert(a.quantity, item.quantity!.unit)), ZERO);
                invariant(compare(used, convert(item.quantity, item.quantity.unit)) <= 0, 'LOCAL_PLAN_CONFLICT', `${item.name} overlaps an active or unreconciled local project. Refresh the source after producer review. This is a planning conflict, not a producer reservation.`, 3);
            }
        }
        p.state = operation === 'project.pause' ? 'paused' : operation === 'project.cancel' ? 'cancelled' : 'active';
        const eventId = this.saveProject(p, p.state, { physicalAction: 'owner performed; not automated' });
        return { project: p, eventId };
    }
    private actualParts(p: Project, value: unknown): Project['actualParts'] {
        const rows = array(value, 'parts', 100).map(v => { const row = object(v); closed(row, ['itemId', 'quantity', 'disposition']); const itemId = id(row['itemId']); const item = p.snapshot?.items.find(x => x.id === itemId); invariant(item, 'UNKNOWN_PART', 'Actual parts must reference an item in the retained source snapshot.'); const q = quantity(row['quantity'], 'actual quantity', true); invariant(item.quantity, 'UNKNOWN_QUANTITY', 'A stock-change request needs a confirmed source quantity.'); convert(q, item.quantity.unit); return { itemId, quantity: q, disposition: choice(row['disposition'], ['used', 'installed', 'returned', 'lost'], 'disposition') }; });
        const keys = rows.map(x => x.itemId + ':' + x.disposition);
        invariant(new Set(keys).size === keys.length, 'DUPLICATE_PART', 'Combine duplicate item/disposition lines.');
        for (const item of p.snapshot?.items ?? []) {
            if (!item.quantity)
                continue;
            const total = rows.filter(x => x.itemId === item.id).reduce((n, x) => add(n, convert(x.quantity, item.quantity!.unit)), ZERO);
            invariant(compare(total, convert(item.quantity, item.quantity.unit)) <= 0, 'ACTUAL_EXCEEDS_SNAPSHOT', 'Actual quantity exceeds the retained stock. Reconcile with Inventory Manager before requesting changes.', 3);
        }
        return rows;
    }
    private record(i: Obj) {
        closed(i, ['id', 'expectedRevision', 'kind', 'text', 'stepId', 'state', 'parts']);
        const p = this.project(id(i['id']));
        this.expect(p, i);
        invariant(['planned', 'active', 'paused'].includes(p.state), 'PROJECT_CLOSED', 'Use correction on closed projects.', 3);
        const kind = choice(i['kind'], ['note', 'measurement', 'issue', 'step', 'parts'], 'kind');
        if (kind === 'step') {
            invariant(p.state !== 'planned', 'NOT_STARTED', 'Start the project before recording assembly steps.', 3);
            const step = p.recipe.steps.find(s => s.id === id(i['stepId']));
            invariant(step, 'STEP_NOT_FOUND', 'Unknown recipe step.');
            const state = choice(i['state'], ['done', 'failed', 'skipped'], 'step state');
            const note = text(i['text'] ?? '', 'note', 4000, true);
            if (state === 'done') {
                invariant(step.prerequisites.every(d => p.stepResults[d]?.state === 'done'), 'PREREQUISITES', 'Complete preceding required steps first.', 3);
                if (step.requiresEvidence)
                    invariant(p.evidenceIds.length > 0 || note.trim().length > 0, 'EVIDENCE_REQUIRED', 'Record a measurement/note or attach result evidence for this step.', 3);
            }
            p.stepResults[step.id] = { state, note, at: now() };
        }
        else if (kind === 'parts')
            p.actualParts = this.actualParts(p, i['parts']);
        else
            p.notes.push({ id: uuid(), text: text(i['text'], 'note', 4000), kind, at: now() });
        const eventId = this.saveProject(p, 'recorded', { kind, stepId: i['stepId'] ?? null });
        return { project: p, eventId };
    }
    private layout(i: Obj) { closed(i, ['id', 'expectedRevision', 'diagram']); const p = this.project(id(i['id'])); this.expect(p, i); invariant(['planned', 'active', 'paused'].includes(p.state), 'PROJECT_CLOSED', 'Closed projects retain their original layout.', 3); const next = validateDiagram(i['diagram']); const original = p.recipe.diagram.components.map(c => c.id).sort(); invariant(stableJson(next.components.map(c => c.id).sort()) === stableJson(original), 'COMPONENT_IDENTITY', 'Layout edits must retain the recipe component identities.'); p.diagram = next; const eventId = this.saveProject(p, 'layout-edited', { note: 'Illustrative layout only; connections are not electrically verified.' }); return { project: p, eventId }; }
    private enqueue(channel: OutboxRecord['channel'], p: Project, eventId: string, payload: Record<string, unknown>): OutboxRecord {
        const eventKey = `${p.id}:${eventId}:${channel}`;
        const old = this.store.get<OutboxRecord>('outbox', eventKey);
        if (old)
            return old;
        const row: OutboxRecord = { id: eventKey, channel, projectId: p.id, subject: p.performer, sourceEventId: eventId, sourceRevision: p.revision, payload, payloadHash: hash(stableJson(payload)), status: 'pending', exportedAt: null, receipt: null, createdAt: now() };
        this.store.db.prepare('INSERT INTO outbox VALUES (?,?,?,?)').run(row.id, p.id, channel, JSON.stringify(row));
        return row;
    }
    private saveOutbox(row: OutboxRecord) { this.store.db.prepare('UPDATE outbox SET body=? WHERE id=?').run(JSON.stringify(row), row.id); }
    exportEnvelope(row: OutboxRecord) { return { format: 'electronic-recipes.exchange-request', version: 1, id: row.id, channel: row.channel, subject: row.subject, sourceRevision: row.sourceRevision, payloadHash: row.payloadHash, payload: row.payload, createdAt: row.createdAt, reviewState: 'owner-reviewed', delivery: 'file-export-is-not-acknowledgement' }; }
    private complete(i: Obj) {
        closed(i, ['id', 'expectedRevision', 'outcome', 'reviewed', 'progressionConsent']);
        const p = this.project(id(i['id']));
        const outcome = choice(i['outcome'], ['success', 'failed', 'incomplete'], 'outcome');
        invariant(i['reviewed'] === true, 'REVIEW_REQUIRED', 'Confirm that this is your reviewed account of what physically happened.');
        const consent = boolean(i['progressionConsent'], 'progressionConsent');
        if (p.state === 'completed') {
            invariant(p.outcome === outcome, 'ALREADY_COMPLETED', 'Use an explicit correction for a changed completion claim.', 4);
            return { project: p, noOp: true, outbox: this.store.list<OutboxRecord>('outbox').filter(x => x.projectId === p.id) };
        }
        this.expect(p, i);
        invariant(['active', 'paused'].includes(p.state), 'NOT_STARTED', 'Only active or paused projects can be completed.', 3);
        if (outcome === 'success')
            invariant(p.recipe.steps.every(s => p.stepResults[s.id]?.state === 'done'), 'INCOMPLETE_STEPS', 'A successful completion requires all reviewed steps to be recorded done.', 3);
        if (outcome !== 'success')
            invariant(p.notes.length > 0 || Object.values(p.stepResults).some(s => s.note.length > 0), 'RESULT_NOTE', 'Add a brief observation for failed or incomplete work.', 3);
        p.state = 'completed';
        p.outcome = outcome;
        const eventId = this.saveProject(p, 'completed', { outcome, reviewed: true, progressionConsent: consent, functionalClaim: 'owner-attested; not independently verified' });
        const outbox: OutboxRecord[] = [];
        if (p.actualParts.length)
            outbox.push(this.enqueue('inventory', p, eventId, { kind: 'stock.adjustment.request', producer: 'app-electronic-recipes', receiver: p.snapshot?.producer.id ?? 'unconfigured', projectId: p.id, projectRevision: p.revision, sourceEventId: eventId, snapshotId: p.snapshotId, baseProducerRevision: p.snapshot?.producer.revision, lines: p.actualParts, reviewState: 'owner-reviewed', authority: 'inventory-producer-must-validate-and-commit' }));
        if (consent)
            outbox.push(this.enqueue('progression', p, eventId, { kind: 'activity.completion.evidence', producer: 'app-electronic-recipes', receiver: 'app-skill-progression', subject: p.performer, projectId: p.id, projectRevision: p.revision, sourceEventId: eventId, recipeId: p.recipe.id, recipeRevision: p.recipe.revision, outcome, ruleRefs: p.recipe.achievements.map(a => ({ id: a.id, revision: a.ruleRevision })), skillRefs: p.recipe.skillRefs, evidenceRefs: p.evidenceIds, reviewState: 'owner-reviewed', consent: true, provenance: p.recipe.provenance, assessment: 'not-performed', award: 'receiver-decision-only' }));
        return { project: p, eventId, outbox, inventoryStatus: p.actualParts.length ? 'pending-request' : 'no-adjustment-requested', progressionStatus: consent ? 'pending-request' : 'not-consented' };
    }
    private correct(i: Obj) { closed(i, ['id', 'expectedRevision', 'text', 'progressionConsent']); const p = this.project(id(i['id'])); this.expect(p, i); const note = text(i['text'], 'correction', 4000); const consent = boolean(i['progressionConsent'], 'progressionConsent'); p.notes.push({ id: uuid(), text: note, at: now(), kind: 'correction' }); const prior = this.store.list<OutboxRecord>('outbox').filter(x => x.projectId === p.id); const eventId = this.saveProject(p, 'corrected', { text: note, supersedes: prior.map(x => x.id) }); const outbox: OutboxRecord[] = []; for (const channel of ['inventory', 'progression'] as const) {
        const prev = prior.filter(x => x.channel === channel);
        if (!prev.length || (channel === 'progression' && !consent))
            continue;
        outbox.push(this.enqueue(channel, p, eventId, { kind: 'source.correction.request', producer: 'app-electronic-recipes', receiver: channel === 'inventory' ? p.snapshot?.producer.id : 'app-skill-progression', subject: p.performer, sourceEventId: eventId, projectId: p.id, projectRevision: p.revision, supersedes: prev.map(x => x.id), note, reviewState: 'owner-reviewed', automaticRevocation: false }));
    } return { project: p, eventId, outbox }; }
    private disassemble(i: Obj) { closed(i, ['id', 'expectedRevision', 'parts', 'note', 'reviewed']); const p = this.project(id(i['id'])); this.expect(p, i); invariant(p.state === 'completed', 'INVALID_TRANSITION', 'Disassembly requires a completed project.', 3); invariant(i['reviewed'] === true, 'REVIEW_REQUIRED', 'Review actual recovered parts; potential salvage is not confirmed stock.'); const parts = this.actualParts(p, i['parts']); invariant(parts.every(x => x.disposition === 'returned'), 'DISASSEMBLY_ROLE', 'Disassembly requests must use returned disposition.'); for (const row of parts) {
        const installed = p.actualParts.filter(a => a.itemId === row.itemId && a.disposition === 'installed').reduce((n, a) => add(n, convert(a.quantity, row.quantity.unit)), ZERO);
        invariant(compare(convert(row.quantity, row.quantity.unit), installed) <= 0, 'RECOVERY_EXCEEDS_INSTALLED', 'Return requests cannot exceed the recorded installed quantity. Use Inventory Manager for new salvage observations.', 3);
    } p.state = 'disassembled'; const note = text(i['note'], 'disassembly note', 4000); p.notes.push({ id: uuid(), text: note, at: now(), kind: 'note' }); const eventId = this.saveProject(p, 'disassembled', { parts, note, stockCommitted: false }); const outbox = parts.length ? [this.enqueue('inventory', p, eventId, { kind: 'recovered-parts.review.request', receiver: p.snapshot?.producer.id, producer: 'app-electronic-recipes', projectId: p.id, sourceEventId: eventId, projectRevision: p.revision, lines: parts, note, requiresProducerInspection: true, stockCommitted: false })] : []; return { project: p, eventId, outbox }; }
    private attach(i: Obj, preview: boolean) { closed(i, ['id', 'expectedRevision', 'base64', 'note']); const p = this.project(id(i['id'])); this.expect(p, i); const b64 = text(i['base64'], 'image', 12 * 1024 * 1024); invariant(/^[A-Za-z0-9+/]*={0,2}$/.test(b64) && b64.length % 4 === 0, 'INVALID_BASE64', 'Malformed image encoding.'); const bytes = Buffer.from(b64, 'base64'); const image = preview ? sanitizeImage(bytes) : storeImage(this.store, bytes); const digest = hash(image.data); const existing = this.store.list<Evidence>('evidence').find(e => e.projectId === p.id && e.sha256 === digest); if (existing)
        return { project: p, evidence: existing, noOp: true }; const ev: Evidence = { id: uuid(), projectId: p.id, sha256: digest, mediaType: image.type, bytes: image.data.length, width: image.width, height: image.height, note: text(i['note'] ?? '', 'note', 2000, true), createdAt: now(), metadataStripped: image.stripped }; this.store.db.prepare('INSERT INTO evidence VALUES (?,?,?)').run(ev.id, p.id, JSON.stringify(ev)); p.evidenceIds.push(ev.id); const eventId = this.saveProject(p, 'evidence-attached', { evidenceId: ev.id, completionUnchanged: true, awardResubmission: false }); return { project: p, evidence: ev, eventId }; }
    private importReceipt(i: Obj) { closed(i, ['receipt']); const receipt = validateReceipt(i['receipt']); const row = this.outbox(receipt.eventId); invariant(receipt.channel === row.channel && receipt.subject === row.subject && receipt.sourceRevision === row.sourceRevision && receipt.payloadHash === row.payloadHash, 'RECEIPT_MISMATCH', 'Receipt does not match event channel, subject, source revision and payload hash.', 4); const expected = String(row.payload['receiver']); invariant(receipt.receiverId === expected && expected !== 'unconfigured', 'RECEIVER_MISMATCH', 'Receipt receiver differs from the selected authority.', 4); const old = this.store.db.prepare('SELECT body FROM receipts WHERE id=?').get(receipt.id); if (old) {
        invariant(stableJson(JSON.parse(String(old['body']))) === stableJson(receipt), 'RECEIPT_CONFLICT', 'Receipt ID was reused with changed content.', 4);
        return { outbox: row, noOp: true };
    } invariant(!row.receipt, 'RECEIPT_CONFLICT', 'An outcome is already recorded. Corrections require an explicit new source event.', 4); this.store.db.prepare('INSERT INTO receipts VALUES (?,?)').run(receipt.id, JSON.stringify(receipt)); row.receipt = receipt; row.status = receipt.status === 'accepted' ? 'acknowledged' : 'rejected'; this.saveOutbox(row); return { outbox: row, authenticity: 'reported receipt only; no signature or live receiver readback verified', stockRefreshRequired: row.channel === 'inventory' }; }
    private importProgress(i: Obj) { closed(i, ['projection', 'subject']); const projection = validateProgress(i['projection']); invariant(projection.subject === id(i['subject'], 'subject'), 'SUBJECT_MISMATCH', 'Choose the exact person whose projection is being imported.', 4); invariant(projection.producer === 'app-skill-progression', 'PRODUCER_MISMATCH', 'Projection must identify the selected progression authority.', 4); const old = this.store.db.prepare('SELECT body FROM progress WHERE subject=? AND revision=?').get(projection.subject, projection.revision); if (old) {
        invariant(stableJson(JSON.parse(String(old['body']))) === stableJson(projection), 'REVISION_CONFLICT', 'Progression revision changed content.', 4);
        return { projection, noOp: true };
    } this.store.db.prepare('INSERT INTO progress VALUES (?,?,?,?)').run(projection.subject, projection.revision, JSON.stringify(projection), now()); return { projection, noOp: false, authority: 'read-only reported projection; no awards created' }; }
    private loadDemo(i: Obj) {
        closed(i, ['confirmed']);
        invariant(i['confirmed'] === true, 'CONFIRMATION', 'Demo data requires explicit confirmation.');
        invariant(this.store.meta('demo') === 'true' || (this.recipes().length === 0 && this.store.list('projects').length === 0 && this.store.list('snapshots').length === 0), 'DEMO_PROFILE_ONLY', 'Load demo data only into a new empty profile. Your existing records are unchanged.', 3);
        if (this.store.meta('demo') === 'true')
            return { loaded: false, noOp: true };
        const dir = path.join(ROOT, 'fixtures', 'recipes');
        for (const filename of fs.readdirSync(dir).filter(n => n.endsWith('.json')))
            this.importRecipe(validateRecipe(parseJson(fs.readFileSync(path.join(dir, filename), 'utf8'))));
        const stock = validateSnapshot(parseJson(fs.readFileSync(path.join(ROOT, 'fixtures', 'demo-stock.json'), 'utf8')));
        stock.observedAt = now();
        stock.exportedAt = stock.observedAt;
        stock.producer.revision = 'demo-' + Date.now();
        this.importSnapshot({ snapshot: stock, setCurrent: true });
        this.store.setMeta('demo', 'true');
        return { loaded: true, source: 'synthetic fixtures', notRealInventory: true };
    }
}
