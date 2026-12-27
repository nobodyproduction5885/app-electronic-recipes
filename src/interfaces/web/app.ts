import type { Context, State } from './context.js';
import type { Recipe, Project, Evidence } from '../../domain/types.js';
import { connect, command, readJsonFile, authFetch } from './api.js';
import { el, button, icon, badge, notice, modal, field, codeBlock, picker, toast } from './ui.js';
import { catalog, renderCards, recipeDetail } from './catalog.js';
import { projects } from './projects.js';
import { resources, outboxes, progress, settings, guide } from './integrations.js';
const app = document.getElementById('app')!;
let busy = false;
const nav = [['recipes', 'Recipe book', 'book'], ['resources', 'Resources', 'box'], ['workbench', 'Workbench', 'tool'], ['journal', 'Project journal', 'journal'], ['outbox', 'Handoffs', 'send'], ['progress', 'Progress', 'award']];
const ctx: Context = { state: null as unknown as State, route: 'recipes', selectedRecipe: null, selectedProject: null, query: '', filter: 'all', category: '',
    go(route, id) { ctx.route = route; ctx.selectedRecipe = route === 'recipe' ? id ?? null : null; ctx.selectedProject = ['workbench', 'journal'].includes(route) ? id ?? null : null; ctx.render(); window.scrollTo(0, 0); },
    setQuery(value) { ctx.query = value; const results = document.getElementById('recipe-results'); if (results)
        renderCards(ctx, results); },
    setFilter(value) { ctx.filter = value; ctx.render(); }, setCategory(value) { ctx.category = value; ctx.render(); },
    render,
    async refresh() { ctx.state = await command<State>('state'); render(); },
    async mutate<T>(operation: string, input: unknown, dryRun = false): Promise<T> { if (busy)
        throw new Error('Another command is in progress. Retry after it completes.'); busy = true; document.body.setAttribute('aria-busy', 'true'); try {
        const result = await command<T>(operation, input, true, dryRun);
        await ctx.refresh();
        if (!dryRun)
            toast('Saved locally.');
        return result;
    }
    finally {
        busy = false;
        document.body.removeAttribute('aria-busy');
    } },
    importStock() { const file = picker('.json,application/json', async (f) => { await ctx.mutate('inventory.import', { raw: await readJsonFile(f) }); d.close(); }, 'Inventory JSON file'); let d: HTMLDialogElement; d = modal('Import a stock projection', el('div', {}, notice('One authoritative inventory', 'Only the documented candidate projection v1 is supported. Import is read-only; it never changes Inventory Manager. Files from an unsupported producer contract need a reviewed adapter.', 'warning'), file, el('p', {}, 'Source revision, observation time, scope and original bytes are retained. Existing projects keep their historical snapshot.')), [button('Choose stock JSON', () => file.click(), 'primary', 'upload')]); },
    plan(recipe) { const title = el('input', { value: recipe.title }), performer = el('input', { value: 'owner', placeholder: 'Stable person/profile reference' }), batch = el('input', { type: 'number', min: 1, max: 1000, value: '1' }); let d: HTMLDialogElement; d = modal('Plan a build', el('div', {}, field('Project title', title), field('Performer / profile reference', performer, 'This reference stays separate from machine names and login credentials.'), field('Batch count', batch), notice('A plan is not a physical action', 'Recipe and current inventory snapshot are frozen for the session. No parts are reserved or deducted. You can keep a blocked plan and resolve the missing information.')), [button('Create plan', async () => { const result = await ctx.mutate<{
            project: Project;
        }>('project.plan', { recipeId: recipe.id, title: title.value, performer: performer.value, batch: Number(batch.value) }); d.close(); ctx.go('workbench', result.project.id); }, 'primary', 'plus')]); },
    showRecipeEditor(recipe) {
        const base: Recipe = recipe ? { ...structuredClone(recipe), revision: recipe.revision + 1, provenance: 'owner-authored', review: { state: 'draft', reviewer: '', reviewedAt: null, note: 'Draft revision — review before physical use.' } } : { format: 'electronic-recipes.recipe', version: 1, id: 'my-recipe', revision: 1, title: 'My first recipe', summary: 'Describe the project you want to build.', outcome: 'A documented physical build', category: 'Electronics', tags: [], minutes: 20, difficulty: 'beginner', policy: 'electronics.v1', review: { state: 'draft', reviewer: '', reviewedAt: null, note: 'Unreviewed draft.' }, provenance: 'owner-authored', safety: ['Identify every component and confirm ratings before connecting power.'], requirements: [{ id: 'part-1', label: 'Confirmed component', quantity: { value: '1', unit: 'each' }, role: 'installed', alternatives: [{ id: 'primary', kind: 'component', label: 'Confirmed component', constraints: [] }], splitLots: false }], steps: [{ id: 'review', title: 'Review the actual hardware', instruction: 'Replace this draft with reviewed component-specific instructions.', requiresEvidence: false, prerequisites: [] }], outputs: [{ label: 'Documented result', quantity: { value: '1', unit: 'each' }, role: 'output' }], yield: { value: '1', unit: 'each' }, skillRefs: [], achievements: [], references: [], diagram: { components: [], connections: [] } };
        const editor = el('textarea', { class: 'json-editor', rows: 18, value: JSON.stringify(base, null, 2), 'aria-label': 'Recipe JSON' });
        const file = picker('.json,application/json', async (f) => { editor.value = await readJsonFile(f); }, 'Recipe JSON file');
        let d: HTMLDialogElement;
        d = modal(recipe ? 'Edit a new draft revision' : 'Create or import a recipe', el('div', {}, notice('Imported recipes are data', 'No scripts, plugins or arbitrary expression evaluation. Stable IDs and immutable revisions preserve historical builds.'), file, button('Load JSON file', () => file.click(), 'secondary', 'upload'), field('Versioned recipe JSON', editor)), [button('Validate', async () => { await command('recipe.validate', { recipe: JSON.parse(editor.value) }); toast('Recipe schema and references are valid. Physical instructions still need review.'); }, 'secondary', 'check'), button('Save recipe revision', async () => { await ctx.mutate('recipe.import', { raw: editor.value }); d.close(); ctx.go('recipes'); }, 'primary')]);
    },
    async previewEvidence(ev: Evidence) { const response = await authFetch('/api/evidence/' + encodeURIComponent(ev.id)); if (!response.ok)
        throw new Error('Evidence cannot be read; check its saved object and digest.'); const url = URL.createObjectURL(await response.blob()); const img = el('img', { src: url, alt: ev.note || 'Build result evidence', class: 'evidence-preview' }); const d = modal('Result evidence', el('div', {}, img, el('p', {}, ev.note), el('p', { class: 'muted' }, 'Local raster evidence · not proof of correct wiring or safe operation.'))); d.addEventListener('close', () => URL.revokeObjectURL(url), { once: true }); }
};
function render() {
    if (!ctx.state)
        return;
    const sidebar = el('aside', { class: 'sidebar' }, el('a', { class: 'brand', href: '#', 'aria-label': 'Electronic Recipes home', onclick: (e: Event) => { e.preventDefault(); ctx.go('recipes'); } }, el('span', { class: 'brand-mark' }, icon('circuit', 25)), el('span', {}, 'Electronic', el('strong', {}, 'Recipes'))));
    const navigation = el('nav', { 'aria-label': 'Main navigation' });
    for (const [key, label, symbol] of nav) {
        const selected = ctx.route === key || (ctx.route === 'recipe' && key === 'recipes');
        const b = button(label!, () => ctx.go(key!), 'nav-item' + (selected ? ' active' : ''), symbol);
        if (selected)
            b.setAttribute('aria-current', 'page');
        if (key === 'outbox') {
            const n = ctx.state.outbox.filter(o => ['pending', 'exported'].includes(o.status)).length;
            if (n)
                b.append(el('span', { class: 'nav-count' }, n));
        }
        navigation.append(b);
    }
    sidebar.append(navigation, el('div', { class: 'sidebar-bottom' }, button('Data & application', () => ctx.go('settings'), 'nav-item' + (ctx.route === 'settings' ? ' active' : ''), 'settings'), button('Getting started', () => ctx.go('guide'), 'nav-item' + (ctx.route === 'guide' ? ' active' : ''), 'help'), el('div', { class: 'local-note' }, el('span', { class: 'online-dot' }), 'Local workspace', el('small', {}, 'Your records stay on this computer.'))));
    const title = ctx.route === 'recipe' ? 'Recipe details' : nav.find(n => n[0] === ctx.route)?.[1] ?? (ctx.route === 'settings' ? 'Data & application' : 'Getting started');
    const top = el('header', { class: 'topbar' }, el('div', { class: 'breadcrumb' }, el('span', {}, 'My workshop'), icon('arrow', 13), el('strong', {}, title)), el('div', { class: 'topbar-right' }, badge(ctx.state.app.demo ? 'Demo profile' : 'Local profile', ctx.state.app.demo ? 'unknown' : 'neutral'), el('span', { class: 'profile-name' }, ctx.state.app.profile), button('Refresh', () => ctx.refresh(), 'icon-button', 'refresh')));
    let page: HTMLElement;
    switch (ctx.route) {
        case 'recipes':
            page = catalog(ctx);
            break;
        case 'recipe':
            page = recipeDetail(ctx);
            break;
        case 'resources':
            page = resources(ctx);
            break;
        case 'workbench':
        case 'journal':
            page = projects(ctx);
            break;
        case 'outbox':
            page = outboxes(ctx);
            break;
        case 'progress':
            page = progress(ctx);
            break;
        case 'settings':
            page = settings(ctx);
            break;
        default: page = guide();
    }
    const main = el('main', { class: 'main', id: 'main-content' }, top, ctx.state.app.demo ? el('div', { class: 'demo-banner' }, icon('info', 15), 'Synthetic demonstration data — not your inventory, verified hardware or earned awards.') : null, page, el('footer', { class: 'footer' }, 'Nobodyworld · Electronic Recipes ' + ctx.state.app.version, el('span', {}, 'Offline edition · CLI + SQLite')));
    app.replaceChildren(sidebar, main);
}
async function boot() { const theme = localStorage.getItem('er.theme'); if (theme === 'dark')
    document.documentElement.dataset['theme'] = 'dark'; try {
    await connect();
    await ctx.refresh();
}
catch (e) {
    app.replaceChildren(el('main', { class: 'login' }, el('div', { class: 'login-card' }, el('span', { class: 'brand-mark' }, icon('circuit', 30)), el('h1', {}, 'Open your local workspace'), el('p', {}, e instanceof Error ? e.message : 'Local session unavailable.'), el('p', { class: 'muted' }, 'Use the one-time URL printed by the running application. Restart it for a fresh code. No account or network service is needed.'), button('Retry connection', boot, 'primary', 'refresh'))));
} }
void boot();
