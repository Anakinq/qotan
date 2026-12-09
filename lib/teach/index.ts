/**
 * Phase 13: Teach QOTAN — Module Index.
 *
 * Re-exports the teach module's public API.
 */

export { createKnowledgeProposal, confirmKnowledgeProposal, rejectKnowledgeProposal, retargetPendingProductProposal, listPendingProposals, getProposal } from './service'
export type { KnowledgeProposal, KnowledgeArea, Operation, ProposalStatus, TeachContext, TeachResult, TeachErrorCode } from './types'
export { KNOWLEDGE_AREAS, OPERATIONS, PROPOSAL_STATUSES } from './types'
