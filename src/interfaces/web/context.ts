import type { Recipe, Evaluation, Snapshot, Project, OutboxRecord, ProgressionView, Evidence } from '../../domain/types.js';
export interface State {
    app: {
        name: string;
        version: string;
        edition: string;
        profile: string;
        demo: boolean;
    };
    recipes: {
        recipe: Recipe;
        evaluation: Evaluation;
    }[];
    snapshot: Snapshot | null;
    snapshotId: string | null;
    snapshots: {
        id: string;
        producer: string;
        revision: string;
        created_at: string;
    }[];
    projects: Project[];
    outbox: OutboxRecord[];
    progression: ProgressionView[];
    evidence: Evidence[];
    capabilities: {
        id: string;
        description: string;
    }[];
    integration: Record<string, string>;
}
export interface Context {
    state: State;
    route: string;
    selectedRecipe: string | null;
    selectedProject: string | null;
    query: string;
    filter: string;
    category: string;
    go: (route: string, id?: string) => void;
    render: () => void;
    refresh: () => Promise<void>;
    mutate: <T = unknown>(op: string, input: unknown, dryRun?: boolean) => Promise<T>;
    setQuery: (v: string) => void;
    setFilter: (v: string) => void;
    setCategory: (v: string) => void;
    showRecipeEditor: (recipe?: Recipe) => void;
    importStock: () => void;
    plan: (recipe: Recipe) => void;
    previewEvidence: (ev: Evidence) => Promise<void>;
}
