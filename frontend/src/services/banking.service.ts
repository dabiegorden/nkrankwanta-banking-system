import { IS_DEMO } from "@/src/services/app-mode"
import { demoBankingService } from "@/src/services/demo-banking.service"
import type { BankingResult, BankingService } from "@/src/types/banking.types"

/**
 * Demo banking records exist only in explicitly selected demo mode. Live
 * (real-auth) sessions never receive fictional records: banking modules
 * report that no banking service is connected until their APIs exist.
 */
export const DEMO_DATA_ENABLED: boolean = IS_DEMO

const unavailable = async (): Promise<BankingResult<never>> => ({
  ok: false,
  error: {
    code: "service_unavailable",
    message: "The banking service is not connected yet. Records will load once the backend API is available.",
  },
})

/** Placeholder until the Express API client exists. Every call reports "not connected". */
const unconnectedBankingService: BankingService = {
  load: unavailable,
  getStorageMode: () => "none",
  resetDemoData: unavailable,
  createUser: unavailable,
  updateUser: unavailable,
  setUserStatus: unavailable,
  updateProfile: unavailable,
  assignCustomersToCollector: unavailable,
  createCustomer: unavailable,
  updateCustomer: unavailable,
  setCustomerStatus: unavailable,
  createAccount: unavailable,
  updateAccountNickname: unavailable,
  setAccountStatus: unavailable,
  createLoan: unavailable,
  updateDraftLoan: unavailable,
  createAssignment: unavailable,
  updateAssignment: unavailable,
  reassignAssignment: unavailable,
  cancelAssignment: unavailable,
  requestReversal: unavailable,
  assignReviewer: unavailable,
  escalateApproval: unavailable,
  claimReview: unavailable,
  approveTransaction: unavailable,
  rejectTransaction: unavailable,
  approveLoan: unavailable,
  rejectLoan: unavailable,
  returnLoanForCorrection: unavailable,
  addLoanNote: unavailable,
  requestLoanDisbursement: unavailable,
  addReconciliationNote: unavailable,
  beginReconciliationReview: unavailable,
  markBatchMatched: unavailable,
  flagBatchDiscrepancy: unavailable,
  resolveBatchDiscrepancy: unavailable,
  startFieldVisit: unavailable,
  recordFieldVisit: unavailable,
  submitCollection: unavailable,
  submitCorrectedCollection: unavailable,
  submitCollectionDeclaration: unavailable,
  addAssignmentNote: unavailable,
  escalateAssignment: unavailable,
  reviewAssignment: unavailable,
  assignException: unavailable,
  claimException: unavailable,
  addExceptionNote: unavailable,
  escalateException: unavailable,
  resolveException: unavailable,
  markNotificationsRead: unavailable,
  updateSettings: unavailable,
  recordExport: unavailable,
}

/** The single banking entry point used by the store. */
export const bankingService: BankingService = DEMO_DATA_ENABLED ? demoBankingService : unconnectedBankingService
