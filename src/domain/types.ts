/** Product-owned v1 contracts. Not an accepted Inventory Manager or organization schema. */
export type Status = 'SUFFICIENT' | 'MISSING' | 'UNKNOWN' | 'INCOMPATIBLE';
export type Json = null | boolean | number | string | Json[] | {
    [key: string]: Json;
};
export interface Quantity {
    value: string;
    unit: string;
}
export interface Specification {
    value: string;
    unit?: string;
    confirmed: boolean;
    source?: string;
}
export interface StockItem {
    id: string;
    name: string;
    kind: string;
    quantity: Quantity | null;
    condition: 'usable' | 'unknown' | 'damaged';
    identity: 'confirmed' | 'unconfirmed';
    availability: 'available' | 'installed' | 'loaned' | 'unknown';
    specifications: Record<string, Specification>;
    tags: string[];
    location?: string;
}
export interface Snapshot {
    format: 'electronic-recipes.inventory-projection';
    version: 1;
    producer: {
        id: string;
        revision: string;
        contract: string;
    };
    observedAt: string;
    exportedAt: string;
    coverage: {
        state: 'partial' | 'complete';
        kinds: string[];
    };
    items: StockItem[];
    provenance: 'synthetic' | 'owner-export';
}
export interface Constraint {
    spec: string;
    op: 'eq' | 'gte' | 'lte';
    value: string;
    unit?: string;
}
export interface Alternative {
    id: string;
    kind: string;
    constraints: Constraint[];
    label: string;
}
export interface Requirement {
    id: string;
    label: string;
    quantity: Quantity;
    role: 'consumable' | 'tool' | 'installed' | 'borrowed';
    alternatives: Alternative[];
    splitLots: boolean;
}
export interface Connection {
    id: string;
    from: string;
    to: string;
    label: string;
}
export interface Placement {
    id: string;
    label: string;
    kind: string;
    x: number;
    y: number;
}
export interface Diagram {
    components: Placement[];
    connections: Connection[];
}
export interface Recipe {
    format: 'electronic-recipes.recipe';
    version: 1;
    id: string;
    revision: number;
    title: string;
    summary: string;
    outcome: string;
    category: string;
    tags: string[];
    minutes: number;
    difficulty: 'beginner' | 'intermediate' | 'advanced';
    policy: 'electronics.v1' | 'neutral.v1';
    review: {
        state: 'draft' | 'reviewed';
        reviewer: string;
        reviewedAt: string | null;
        note: string;
    };
    provenance: 'synthetic' | 'owner-authored' | 'ai-draft';
    safety: string[];
    requirements: Requirement[];
    steps: {
        id: string;
        title: string;
        instruction: string;
        requiresEvidence: boolean;
        prerequisites: string[];
    }[];
    outputs: {
        label: string;
        quantity: Quantity;
        role: 'output' | 'byproduct' | 'recoverable';
    }[];
    yield: Quantity;
    skillRefs: string[];
    achievements: {
        id: string;
        title: string;
        ruleRevision: string;
    }[];
    references: {
        title: string;
        url: string;
    }[];
    board?: {
        manufacturer: string;
        model: string;
        revision: string;
        datasheet: string;
        confirmed: boolean;
    };
    diagram: Diagram;
}
export interface Allocation {
    requirementId: string;
    alternativeId: string;
    itemId: string;
    quantity: Quantity;
    role: Requirement['role'];
}
export interface RequirementResult {
    id: string;
    label: string;
    status: Status;
    needed: Quantity;
    available: Quantity;
    reasons: string[];
    candidateIds: string[];
}
export interface Evaluation {
    format: 'electronic-recipes.evaluation';
    version: 1;
    recipeId: string;
    recipeRevision: number;
    snapshotId: string | null;
    snapshotRevision: string | null;
    policy: string;
    evaluator: '1.0.0';
    asOf: string | null;
    evaluatedAt: string;
    status: Status;
    requirements: RequirementResult[];
    allocations: Allocation[];
    freshness: 'fresh' | 'stale' | 'absent' | 'future';
    review: 'draft' | 'reviewed';
    stockStatus: Status;
    electricalSuitability: 'confirmed-for-rules' | 'unverified' | 'not-applicable';
    skillPrerequisites: 'not-assessed';
    functionalVerification: 'not-performed';
    reservation: 'unsupported';
    warnings: string[];
    searchStates: number;
    batch: number;
}
export type ProjectState = 'planned' | 'active' | 'paused' | 'completed' | 'cancelled' | 'disassembled';
export interface Project {
    id: string;
    revision: number;
    title: string;
    performer: string;
    state: ProjectState;
    recipe: Recipe;
    snapshot: Snapshot | null;
    snapshotId: string | null;
    evaluation: Evaluation;
    createdAt: string;
    updatedAt: string;
    stepResults: Record<string, {
        state: 'done' | 'failed' | 'skipped';
        note: string;
        at: string;
    }>;
    notes: {
        id: string;
        text: string;
        at: string;
        kind: 'note' | 'measurement' | 'issue' | 'correction';
    }[];
    actualParts: {
        itemId: string;
        quantity: Quantity;
        disposition: 'used' | 'installed' | 'returned' | 'lost';
    }[];
    evidenceIds: string[];
    outcome: 'not-tested' | 'success' | 'failed' | 'incomplete';
    diagram: Diagram;
}
export type Channel = 'inventory' | 'progression';
export interface OutboxRecord {
    id: string;
    channel: Channel;
    projectId: string;
    subject: string;
    sourceEventId: string;
    sourceRevision: number;
    payload: Record<string, unknown>;
    payloadHash: string;
    status: 'pending' | 'exported' | 'acknowledged' | 'rejected';
    exportedAt: string | null;
    receipt: Receipt | null;
    createdAt: string;
}
export interface Receipt {
    format: 'electronic-recipes.exchange-receipt';
    version: 1;
    id: string;
    eventId: string;
    payloadHash: string;
    channel: Channel;
    subject: string;
    sourceRevision: number;
    receiverId: string;
    receiverRevision: string;
    status: 'accepted' | 'rejected';
    occurredAt: string;
    note: string;
}
export interface ProgressionView {
    format: 'electronic-recipes.progression-projection';
    version: 1;
    producer: string;
    revision: string;
    subject: string;
    observedAt: string;
    awards: {
        id: string;
        title: string;
        ruleRevision: string;
        status: 'earned' | 'revoked';
        sourceEventId: string;
    }[];
}
export interface Evidence {
    id: string;
    projectId: string;
    sha256: string;
    mediaType: string;
    bytes: number;
    width: number;
    height: number;
    note: string;
    createdAt: string;
    metadataStripped: boolean;
}
export class AppError extends Error {
    constructor(public code: string, message: string, public exitCode = 2, public details: unknown = undefined) { super(message); this.name = 'AppError'; }
}
export function invariant(condition: unknown, code: string, message: string, exitCode = 2): asserts condition {
    if (!condition)
        throw new AppError(code, message, exitCode);
}
