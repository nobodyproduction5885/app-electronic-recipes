import type { Context } from './context.js';
import { el, button, icon, badge, statusBadge, notice, empty, table, modal, codeBlock, date } from './ui.js';
import { diagramView } from './diagram.js';
import { command, saveFile } from './api.js';
import type { Recipe } from '../../domain/types.js';
export function catalog(ctx: Context): HTMLElement {
    const items = ctx.state.recipes;
    const content = el('div', { class: 'page' });
    content.append(el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, 'Recipe book'), el('p', { class: 'subtitle' }, 'Find your next build. Start with what you already own.')), el('div', { class: 'actions' }, button('New recipe', () => ctx.showRecipeEditor(), 'secondary', 'plus'), button('Import stock', () => ctx.importStock(), 'primary', 'upload'))));
    if (!items.length) {
        content.append(empty('Your workbench starts here', 'Import your own recipe and stock JSON, or explore an isolated synthetic example.', button('Explore demo', () => { const b = el('div', {}, notice('Synthetic examples only', 'Demo data is allowed only in an empty profile. It is not your inventory, verified hardware or earned progress.', 'warning')); let d: HTMLDialogElement; const confirm = button('Load demo in this empty profile', async () => { await ctx.mutate('demo.load', { confirmed: true }); d.close(); }, 'primary'); d = modal('Explore the recipe workbench', b, [confirm]); }, 'primary', 'play')));
        return content;
    }
    const ready = items.filter(i => i.evaluation.status === 'SUFFICIENT').length, active = ctx.state.projects.filter(p => ['active', 'paused'].includes(p.state)).length;
    content.append(el('div', { class: 'metric-strip' }, ...[[String(items.length), 'Local recipes', 'book'], [String(ready), 'Ready to plan', 'check'], [String(items.length - ready), 'Need attention', 'info'], [String(active), 'Active builds', 'tool']].map(([value, label, symbol]) => el('div', { class: 'metric' }, icon(symbol!, 21), el('div', {}, el('strong', {}, value!), el('span', {}, label!))))));
    const search = el('input', { type: 'search', placeholder: 'Search recipes, components or tags…', value: ctx.query, 'aria-label': 'Search recipes' });
    search.addEventListener('input', () => ctx.setQuery(search.value));
    const categories = el('select', { 'aria-label': 'Recipe category' }, el('option', { value: '' }, 'All categories'), ...[...new Set(items.map(i => i.recipe.category))].map(c => el('option', { value: c }, c)));
    categories.value = ctx.category;
    categories.addEventListener('change', () => ctx.setCategory(categories.value));
    content.append(el('div', { class: 'catalog-toolbar' }, el('div', { class: 'search' }, icon('search', 18), search), categories));
    const tabs = el('div', { class: 'tabs', role: 'group', 'aria-label': 'Availability filter' });
    for (const [key, label] of [['all', 'All recipes'], ['SUFFICIENT', 'Ready to plan'], ['MISSING', 'Missing parts'], ['UNKNOWN', 'Needs review'], ['INCOMPATIBLE', 'Incompatible']]) {
        const b = button(label!, () => ctx.setFilter(key!), 'tab' + (ctx.filter === key ? ' active' : ''));
        b.setAttribute('aria-pressed', String(ctx.filter === key));
        tabs.append(b);
    }
    content.append(tabs);
    const grid = el('div', { class: 'recipe-grid', id: 'recipe-results' });
    content.append(grid);
    renderCards(ctx, grid);
    content.append(el('div', { class: 'bottom-note' }, icon('info', 16), 'Availability is evaluated against a snapshot. It does not reserve stock or certify electrical safety.'));
    return content;
}
export function renderCards(ctx: Context, grid: HTMLElement) {
    grid.replaceChildren();
    const q = ctx.query.trim().toLowerCase();
    const rows = ctx.state.recipes.filter(({ recipe: r, evaluation: e }) => (ctx.filter === 'all' || e.status === ctx.filter) && (!ctx.category || r.category === ctx.category) && [r.title, r.summary, ...r.tags, ...r.requirements.map(r => r.label)].join(' ').toLowerCase().includes(q));
    if (!rows.length) {
        grid.append(empty('No matching recipes', 'Try a broader search or change the availability filter.'));
        return;
    }
    const order: Record<string, number> = { SUFFICIENT: 0, MISSING: 1, UNKNOWN: 2, INCOMPATIBLE: 3 };
    rows.sort((a, b) => (order[a.evaluation.status] ?? 4) - (order[b.evaluation.status] ?? 4) || a.recipe.title.localeCompare(b.recipe.title));
    for (const { recipe: r, evaluation: e } of rows) {
        const card = el('article', { class: 'recipe-card', 'data-recipe': r.id });
        const media = el('button', { class: 'recipe-art', type: 'button', 'aria-label': 'Review ' + r.title, onclick: () => ctx.go('recipe', r.id) }, diagramView(r.diagram, { small: true }));
        const body = el('div', { class: 'recipe-card-body' }, el('div', { class: 'card-topline' }, el('span', { class: 'category' }, r.category), statusBadge(e.status)), el('h2', {}, r.title), el('p', {}, r.summary), el('div', { class: 'card-meta' }, el('span', {}, icon('clock', 14), r.minutes + ' min'), el('span', {}, r.difficulty), el('span', {}, r.requirements.length + ' resources')), el('div', { class: 'card-footer' }, el('span', { class: 'muted' }, r.review.state === 'draft' ? 'Draft · review required' : 'Review ' + r.revision + (r.provenance === 'synthetic' ? ' · fixture' : '')), button('Review recipe', () => ctx.go('recipe', r.id), 'text', 'arrow')));
        card.append(media, body);
        grid.append(card);
    }
}
export function recipeDetail(ctx: Context): HTMLElement {
    const row = ctx.state.recipes.find(r => r.recipe.id === ctx.selectedRecipe);
    if (!row)
        return empty('Recipe not found', 'Return to the recipe book.', button('Recipe book', () => ctx.go('recipes')));
    const { recipe: r, evaluation: e } = row;
    const content = el('div', { class: 'page' });
    content.append(button('Recipe book', () => ctx.go('recipes'), 'text', 'back'), el('div', { class: 'page-heading' }, el('div', {}, el('h1', {}, r.title), el('p', { class: 'subtitle' }, r.summary)), el('div', { class: 'actions' }, button('Export JSON', () => saveFile(r.id + '.json', JSON.stringify(r, null, 2)), 'secondary', 'download'), button('Plan a build', () => ctx.plan(r), 'primary', 'plus'))));
    content.append(el('div', { class: 'detail-meta' }, statusBadge(e.status), badge(r.category), badge(r.difficulty), el('span', {}, icon('clock', 16), r.minutes + ' minutes'), el('span', {}, 'Revision ' + r.revision)));
    if (r.provenance === 'synthetic')
        content.append(notice('Software fixture — not a verified circuit', 'The sample is useful for exercising planning and journaling. Replace its assumptions with identified, reviewed physical parts before real use.', 'warning'));
    const main = el('div', { class: 'detail-layout' });
    const left = el('section', {}, el('div', { class: 'panel diagram-panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Connection guide'), el('span', { class: 'muted' }, 'Illustration · not simulation')), diagramView(r.diagram), el('p', { class: 'panel-note' }, 'Each connection is a draft or reviewed instruction—not a measured electrical connection.')));
    left.append(el('div', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Connections')), connectionTable(r)));
    left.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Assembly steps')), el('ol', { class: 'steps' }, ...r.steps.map((s, j) => el('li', {}, el('span', { class: 'step-number' }, String(j + 1)), el('div', {}, el('h3', {}, s.title), el('p', {}, s.instruction), s.requiresEvidence ? badge('Record a result', 'neutral') : null))))));
    const right = el('aside', { class: 'detail-sidebar' });
    right.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Materials & tools'), badge(String(r.requirements.length))), el('div', { class: 'materials' }, ...e.requirements.map(req => el('div', { class: 'material-row' }, el('span', { class: 'material-icon' }, icon(req.status === 'SUFFICIENT' ? 'check' : 'info', 18)), el('div', {}, el('strong', {}, req.label), el('small', {}, 'Need ' + req.needed.value + ' ' + req.needed.unit + ' · confirmed ' + req.available.value), el('span', { class: 'text-status ' + req.status.toLowerCase() }, req.status.toLowerCase()), req.reasons.length ? el('details', {}, el('summary', {}, 'Why?'), el('ul', {}, ...req.reasons.map(t => el('li', {}, t)))) : null)))), el('div', { class: 'panel-foot' }, 'Snapshot as of ' + date(e.asOf))));
    right.append(el('section', { class: 'panel' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Review & provenance')), el('div', { class: 'panel-content' }, el('p', {}, 'Instructions: ' + r.review.state), el('p', {}, 'Reviewer: ' + (r.review.reviewer || 'Not yet reviewed')), el('p', { class: 'muted' }, r.review.note), button('Edit a draft revision', () => ctx.showRecipeEditor(r), 'secondary', 'code'), button('Record owner review', () => review(ctx, r), 'secondary', 'check'))));
    right.append(el('section', { class: 'panel safety' }, el('div', { class: 'panel-heading' }, el('h2', {}, 'Before connecting power')), el('ul', {}, ...r.safety.map(s => el('li', {}, s)))));
    main.append(left, right);
    content.append(main, el('details', { class: 'panel developer-detail' }, el('summary', {}, 'Inspect evaluation JSON'), codeBlock(e)));
    return content;
}
function connectionTable(r: Recipe) { return table(['From', 'To', 'Connection'], r.diagram.connections.map(w => [r.diagram.components.find(c => c.id === w.from)?.label ?? w.from, r.diagram.components.find(c => c.id === w.to)?.label ?? w.to, w.label])); }
function review(ctx: Context, r: Recipe) { const who = el('input', { value: 'owner', placeholder: 'Reviewer' }), note = el('textarea', { rows: 4, placeholder: 'What did you review? Record hardware assumptions and unresolved limits.' }); const body = el('div', {}, notice('Review is not certification', 'Review creates a new immutable recipe revision. It does not verify a physical circuit or alter existing project records.', 'warning'), el('label', { class: 'field' }, el('span', {}, 'Reviewer'), who), el('label', { class: 'field' }, el('span', {}, 'Review note'), note)); let d: HTMLDialogElement; d = modal('Review recipe revision', body, [button('Save reviewed revision', async () => { await ctx.mutate('recipe.review', { id: r.id, expectedRevision: r.revision, reviewer: who.value, note: note.value }); d.close(); }, 'primary')]); }
