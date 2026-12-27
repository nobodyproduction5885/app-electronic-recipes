import { type Policy } from '../domain/evaluation.js';
/** Shipped policy, never executable instructions from imported recipes. */
export const electronicsPolicy: Policy = (recipe, item) => {
    if (item.kind === 'microcontroller') {
        const b = recipe.board;
        if (!b?.confirmed)
            return { status: 'unknown', reasons: ['Identify the actual board, revision and vendor datasheet before selecting pins or firmware.'] };
        const model = item.specifications['boardModel'], revision = item.specifications['boardRevision'];
        if (!model?.confirmed || !revision?.confirmed)
            return { status: 'unknown', reasons: ['Board identity or revision is unconfirmed.'] };
        if (model.value !== b.model || revision.value !== b.revision)
            return { status: 'no', reasons: ['Confirmed board does not match this reviewed board profile.'] };
    }
    return { status: 'yes', reasons: [] };
};
