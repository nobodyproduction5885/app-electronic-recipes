import type { Context } from './context.js';
import { el, button, icon, badge, notice, empty, table, modal, field, codeBlock, date, picker, toast } from './ui.js';
import { command, readJsonFile, saveFile, authFetch } from './api.js';
import type { ProgressionView, OutboxRecord } from '../../domain/types.js';
export function resources(ctx: Context): HTMLElement {
    const s = ctx.state.snapshot;
    const page = el('div', { class: 'page' }, el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, 'Your resources'), el('p', { class: 'subtitle' }, 'A read-only view of the stock your inventory source reported.')), button('Import stock JSON', () => ctx.importStock(), 'primary', 'upload')));
    if (!s) {
        page.append(empty('No stock projection yet', 'Import a supported versioned JSON projection. Until then, absence is unknown—not zero.', button('Choose inventory file', () => ctx.importStock(), 'primary', 'upload')));
        return page;
    }
    page.append(notice(s.provenance === 'synthetic' ? 'Synthetic stock — not your belongings' : 'Source-referenced inventory', `Producer: ${s.producer.id} · revision ${s.producer.revision}. Selecting, planning or completing a recipe never edits this snapshot.`, s.provenance === 'synthetic' ? 'warning' : 'info'));
    const choose = el('select', { 'aria-label': 'Current stock snapshot' }, ...ctx.state.snapshots.map(v => el('option', { value: v.id }, v.producer + ' / ' + v.revision)));
    choose.value = ctx.state.snapshotId ?? '';
    choose.addEventListener('change', () => { void ctx.mutate('inventory.select', { id: choose.value }).catch(e => toast(e.message, true)); });
    page.append(el('div', { class: 'panel source-summary' }, el('div', {}, el('span', { class: 'eyelabel' }, 'Observed'), el('strong', {}, date(s.observedAt))), el('div', {}, el('span', { class: 'eyelabel' }, 'Coverage'), el('strong', {}, s.coverage.state + ' for ' + s.coverage.kinds.length + ' kinds')), el('div', {}, el('span', { class: 'eyelabel' }, 'Current projection'), choose)));
    const query = el('input', { type: 'search', placeholder: 'Find a component…', 'aria-label': 'Find a component' }), rows = el('div');
    const draw = () => { const q = query.value.toLowerCase(); rows.replaceChildren(table(['Component', 'Quantity', 'Condition / identity', 'Key specifications', 'Source item'], s.items.filter(i => [i.name, i.kind, ...i.tags].join(' ').toLowerCase().includes(q)).map(i => [el('div', { class: 'stock-name' }, icon(i.kind === 'microcontroller' ? 'circuit' : 'box', 21), el('div', {}, el('strong', {}, i.name), el('small', {}, i.kind + (i.location ? ' · ' + i.location : '')))), i.quantity ? i.quantity.value + ' ' + i.quantity.unit : badge('Unknown', 'unknown'), el('div', { class: 'stack' }, badge(i.identity, i.identity === 'confirmed' ? 'sufficient' : 'unknown'), el('small', {}, i.condition + ' · ' + i.availability)), el('div', { class: 'spec-list' }, ...Object.entries(i.specifications).map(([name, v]) => el('span', {}, name + ': ' + v.value + (v.unit ? ' ' + v.unit : '') + (v.confirmed ? '' : ' (unconfirmed)')))), button(i.id, () => modal('Source item', codeBlock(i)), 'text')]))); };
    query.addEventListener('input', draw);
    draw();
    page.append(el('div', { class: 'catalog-toolbar' }, el('div', { class: 'search' }, icon('search', 18), query)), el('section', { class: 'panel' }, rows));
    const checks = ctx.state.recipes.map(({ recipe: r }) => { const input = el('input', { type: 'checkbox', value: r.id }); return { input, node: el('label', { class: 'check-label' }, input, r.title) }; });
    page.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Can these be built together?')), el('div', { class: 'panel-content' }, el('p', { class: 'muted' }, 'Recipes that are individually ready may compete for a single breadboard, source or component. Evaluate a selected set before planning simultaneous builds.'), el('div', { class: 'selection-grid' }, ...checks.map(c => c.node)), button('Evaluate joint allocation', async () => { const result = await command('availability.set', { recipeIds: checks.filter(c => c.input.checked).map(c => c.input.value) }); modal('Joint allocation result', codeBlock(result)); }, 'secondary', 'circuit'))));
    return page;
}
export function outboxes(ctx: Context): HTMLElement {
    const file = picker('.json,application/json', async (f) => { await ctx.mutate('receipt.import', { receipt: JSON.parse(await readJsonFile(f)) }); }, 'Import receiver receipt');
    const page = el('div', { class: 'page' }, el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, 'Handoff queue'), el('p', { class: 'subtitle' }, 'One reviewed request. Stable identity. Truthful delivery status.')), el('div', { class: 'actions' }, file, button('Import a receipt', () => file.click(), 'primary', 'upload'))));
    page.append(notice('Exported does not mean committed', 'Inventory Manager must commit physical changes. Skill Progression decides awards. Imported receipts are reported evidence—not authenticated live readback.'));
    if (!ctx.state.outbox.length) {
        page.append(empty('Nothing waiting to leave', 'Complete a reviewed project with actual parts or consented progression evidence. The two channels stay independent.'));
        return page;
    }
    for (const channel of ['inventory', 'progression'] as const) {
        const rows = ctx.state.outbox.filter(o => o.channel === channel);
        page.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, channel === 'inventory' ? 'Inventory adjustments' : 'Progression evidence'), badge(String(rows.length))), rows.length ? table(['Source project', 'Status', 'Event / revision', 'Actions'], rows.map(o => [el('div', {}, el('strong', {}, ctx.state.projects.find(p => p.id === o.projectId)?.title ?? o.projectId), el('small', {}, o.subject)), badge(o.status, o.status === 'acknowledged' ? 'sufficient' : o.status === 'rejected' ? 'incompatible' : 'unknown'), el('div', {}, el('code', {}, o.sourceEventId.slice(0, 12) + '…'), el('small', {}, 'Source revision ' + o.sourceRevision + ' · ' + date(o.createdAt))), el('div', { class: 'actions' }, button('Inspect', () => inspectOutbox(ctx, o), 'text', 'code'), button('Export', async () => { const payload = await ctx.mutate('outbox.export', { id: o.id }); saveFile(channel + '-' + o.sourceEventId + '.json', JSON.stringify(payload, null, 2)); toast('Download initiated. Receiver acknowledgement is still separate.'); }, 'secondary', 'download'))])) : el('div', { class: 'panel-content muted' }, 'No requests in this channel.')));
    }
    return page;
}
function inspectOutbox(ctx: Context, o: OutboxRecord) { modal('Reviewed ' + o.channel + ' request', el('div', {}, el('p', {}, 'Current status: ' + o.status), codeBlock(o.payload), o.receipt ? codeBlock(o.receipt) : notice('No receiver receipt', 'This event does not establish a stock change or an award.'))); }
export function progress(ctx: Context): HTMLElement {
    const subjects = [...new Set([...ctx.state.projects.map(p => p.performer), ...ctx.state.progression.map(p => p.subject)])];
    let selected = subjects[0] ?? 'owner';
    const view = el('div');
    const choose = el('input', { value: selected, 'aria-label': 'Progression subject' });
    const importFile = picker('.json,application/json', async (f) => { await ctx.mutate('progression.import', { projection: JSON.parse(await readJsonFile(f)), subject: choose.value }); }, 'Import subject progress');
    const page = el('div', { class: 'page' }, el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, 'Personal progress'), el('p', { class: 'subtitle' }, 'Your learning travels with you. This app records evidence, not XP.')), el('div', { class: 'actions' }, importFile, button('Import progress', () => importFile.click(), 'primary', 'upload'))));
    page.append(notice('One person, one progression authority', 'Skill Progression owns XP and achievements. Mastery Passport owns assessed competence. This screen shows source-attributed projections only.'));
    const draw = () => {
        selected = choose.value;
        const snapshots = ctx.state.progression.filter(p => p.subject === selected).sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
        const latest = snapshots[0];
        view.replaceChildren();
        if (latest)
            view.append(el('div', { class: 'source-summary panel' }, el('div', {}, el('span', { class: 'eyelabel' }, 'Source'), el('strong', {}, latest.producer)), el('div', {}, el('span', { class: 'eyelabel' }, 'As of'), el('strong', {}, date(latest.observedAt))), el('div', {}, el('span', { class: 'eyelabel' }, 'Revision'), el('strong', {}, latest.revision))));
        const awards = latest?.awards ?? [];
        view.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Reported achievements')), awards.length ? el('div', { class: 'award-grid' }, ...awards.map(a => el('div', { class: 'award' }, icon('award', 30), el('h3', {}, a.title), badge(a.status, a.status === 'earned' ? 'sufficient' : 'incompatible'), el('small', {}, a.ruleRevision)))) : empty('No earned-state projection', 'Completing a project here does not mint an award. Import a person-scoped projection from the progression owner.')));
        view.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Possible learning activities'), badge('Candidates · not admitted')), el('div', { class: 'activity-list' }, ...ctx.state.recipes.map(({ recipe: r }) => el('div', { class: 'activity' }, icon('lock', 22), el('div', {}, el('h3', {}, r.title), el('p', {}, r.skillRefs.join(' · '))), button('View recipe', () => ctx.go('recipe', r.id), 'text', 'arrow'))))));
    };
    choose.addEventListener('change', draw);
    draw();
    page.append(el('div', { class: 'subject-toolbar' }, field('Scoped subject / profile reference', choose)), view, button('Export activity catalog', async () => saveFile('activities.json', JSON.stringify(await command('activity.catalog'), null, 2)), 'secondary', 'download'));
    return page;
}
export function settings(ctx: Context): HTMLElement {
    const page = el('div', { class: 'page' }, el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, 'Data & application'), el('p', { class: 'subtitle' }, 'Local ownership, inspectable contracts and recoverable work.'))));
    const backup = button('Create backup', async () => { const response = await authFetch('/api/backup', { method: 'POST' }); if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error.message);
    } saveFile('electronic-recipes-' + new Date().toISOString().slice(0, 10) + '.erbackup.gz', await response.blob(), 'application/gzip'); toast('Consistent database and evidence backup download initiated.'); }, 'primary', 'download');
    const verify = picker('.gz,application/gzip', async (file) => { if (file.size > 64 * 1024 * 1024)
        throw new Error('Backup exceeds 64 MiB.'); const response = await authFetch('/api/backup/verify', { method: 'POST', headers: { 'content-type': 'application/gzip' }, body: file }); const data = await response.json(); if (!data.ok)
        throw new Error(data.error.message); modal('Backup verified', codeBlock(data.result)); }, 'Verify backup file');
    const restore = picker('.gz,application/gzip', async (file) => { if (file.size > 64 * 1024 * 1024)
        throw new Error('Backup exceeds 64 MiB.'); let d: HTMLDialogElement; d = modal('Restore into a new profile', el('div', {}, notice('The current profile will remain unchanged', 'The restore is verified before writing and always targets a new sibling profile. You will need to restart the app with that profile.'), el('p', {}, file.name)), [button('Verify and restore', async () => { const response = await authFetch('/api/backup/restore', { method: 'POST', headers: { 'content-type': 'application/gzip', 'x-er-confirm': 'restore-new-profile' }, body: file }); const data = await response.json(); if (!data.ok)
            throw new Error(data.error.message); d.close(); modal('Restored profile', el('div', {}, el('p', {}, 'Original profile unchanged. Restart with the new absolute profile path:'), codeBlock(data.result.destination), codeBlock(data.result))); }, 'primary')]); }, 'Restore backup file');
    page.append(el('div', { class: 'settings-grid' }, el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Backup & recovery')), el('div', { class: 'panel-content' }, el('p', {}, 'A portable, hash-checked gzip envelope contains a consistent SQLite logical snapshot and referenced evidence. It never copies a live WAL file.'), el('p', { class: 'muted' }, 'Limit: 40 MiB of evidence and 64 MiB total. No user data is encrypted automatically.'), el('div', { class: 'stack' }, backup, verify, restore, button('Verify a backup', () => verify.click(), 'secondary', 'check'), button('Restore to a new profile', () => restore.click(), 'secondary', 'refresh')))), el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Local profile')), el('div', { class: 'panel-content' }, el('dl', { class: 'definition' }, el('dt', {}, 'Profile'), el('dd', {}, ctx.state.app.profile), el('dt', {}, 'Edition'), el('dd', {}, 'Offline native-web'), el('dt', {}, 'Storage'), el('dd', {}, 'SQLite + private media'), el('dt', {}, 'Version'), el('dd', {}, ctx.state.app.version)), button('Run diagnostics', async () => modal('Application diagnostics', codeBlock(await command('doctor'))), 'secondary', 'code'), button('Toggle dark / light theme', () => { const theme = document.documentElement.dataset['theme'] === 'dark' ? 'light' : 'dark'; document.documentElement.dataset['theme'] = theme; localStorage.setItem('er.theme', theme); }, 'secondary')))));
    page.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Discoverable utilities'), button('Export capabilities', async () => saveFile('electronic-recipes-capabilities.json', JSON.stringify(await command('capabilities'), null, 2)), 'secondary', 'download')), el('div', { class: 'panel-content' }, el('p', {}, 'An agent can use the documented CLI instead of clicking the workbench. This catalog describes implemented operations, not permissions, installed providers or physical safety.'), table(['Capability', 'Utility'], ctx.state.capabilities.map(c => [el('code', {}, c.id), c.description])))));
    return page;
}
export function guide(): HTMLElement {
    return el('div', { class: 'page guide' }, el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, 'From parts to a recorded build'), el('p', { class: 'subtitle' }, 'A practical workflow, without duplicate stock or invented awards.'))), ...[
        ['1', 'Bring in a source projection', 'Inventory Manager owns identifying items, deduplication, quantities and salvage. Import the candidate JSON projection described in docs/CONTRACTS.md. A genuine producer exchange has not yet been qualified. Missing data stays unknown.'],
        ['2', 'Review a recipe and its requirements', 'Inspect materials, alternatives, ratings, units and instructions. Recipes imported from AI remain drafts. Shared tags help search; they cannot prove electrical compatibility. Review creates a new immutable revision.'],
        ['3', 'Plan, start and record physical work', 'A plan freezes the recipe and snapshot. Start only after required checks pass. Pause, add quick notes, attach a photograph and record actual components. Diagram edits are illustrative, never a simulator or automatic pin-map selection.'],
        ['4', 'Complete honestly', 'A successful build needs its steps recorded. Failed or incomplete experiments also matter. Completion is an owner-attested event. The app never turns a click or a photo into proven circuit function.'],
        ['5', 'Hand off, then reconcile', 'Stock adjustment and progression requests have separate durable identities. Export them for the owning application, then import matching receipts. A downloaded file does not establish committed stock or XP. Refresh the inventory projection after the producer changes stock.'],
        ['6', 'Keep the evidence recoverable', 'Back up regularly and verify a fresh restore. A backup does not include credentials or a live organization service. The app stays useful when the inventory and progression producers are offline.']
    ].map(([n, title, text]) => el('section', { class: 'guide-step' }, el('span', { class: 'step-number' }, n!), el('div', {}, el('h2', {}, title!), el('p', {}, text!)))), notice('No device operations', 'This edition does not flash firmware, access serial/USB, simulate circuit behavior or choose pin maps for unidentified boards. Those need separately reviewed, hardware-specific capabilities.', 'warning'));
}
