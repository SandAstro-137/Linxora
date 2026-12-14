import { getLevelPayout, type Dispute, type JobFreelancer, type Transaction } from "@shared/schema";
import { storage } from "../storage";

type LedgerKind =
  | "payout"
  | "escrow"
  | "refund"
  | "deposit"
  | "withdrawal"
  | "transfer"
  | "fee"
  | "adjustment"
  | "other";

export interface TransactionHistoryEntry {
  id: string;
  transactionId: string;
  date: string | null;
  type: string;
  typeKey: LedgerKind;
  status: string;
  direction: "credit" | "debit";
  amount: number;
  accountName: string;
  accountRole: string;
  jobId: string | null;
  jobTitle: string | null;
  jobUrl: string | null;
  projectAmount: number | null;
  platformFee: number | null;
  freelancerPayout: number | null;
}

export interface TransactionHistoryTotals {
  totalCount: number;
  payoutCount: number;
  projectAmount: number;
  platformFees: number;
  freelancerPayouts: number;
  escrowed: number;
  refunded: number;
}

// One row per calendar month, for bookkeeping and tax filing.
export interface TransactionHistoryMonth extends TransactionHistoryTotals {
  month: string;
  label: string;
}

export interface TransactionHistory {
  summary: TransactionHistoryTotals;
  monthly: TransactionHistoryMonth[];
  entries: TransactionHistoryEntry[];
}

export interface TransactionHistoryOptions {
  from?: Date | null;
  to?: Date | null;
}

// Query-string bounds arrive as ISO timestamps. An absent value means "unbounded".
export function parseHistoryDateParam(value: unknown): { date: Date | null; valid: boolean } {
  if (typeof value !== "string" || value.trim() === "") return { date: null, valid: true };
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? { date: null, valid: false } : { date: parsed, valid: true };
}

// Money movements are recorded as wallet transactions whose hash names the
// event. That hash is the only thing tying an old transaction back to its job,
// so the history is rebuilt from it (a new ledger table would show nothing
// that happened before it existed).
const HASH_CLASSES: { prefix: string; kind: LedgerKind; label: string }[] = [
  { prefix: "job-payment", kind: "payout", label: "Escrow payment to freelancer" },
  { prefix: "auto-complete-payout", kind: "payout", label: "Escrow payment to freelancer (auto-completed)" },
  { prefix: "dispute-payout", kind: "payout", label: "Dispute payment to freelancer" },
  { prefix: "cancel-payout", kind: "payout", label: "Cancellation payment to freelancer" },
  { prefix: "escrow-lock-seed", kind: "escrow", label: "Escrow funded" },
  { prefix: "escrow-lock", kind: "escrow", label: "Escrow funded" },
  { prefix: "deadline-dispute-relock", kind: "escrow", label: "Escrow relocked for dispute" },
  { prefix: "auto-complete", kind: "escrow", label: "Escrow released (auto-completed)" },
  { prefix: "job-withdraw-refund", kind: "refund", label: "Job withdrawal refund" },
  { prefix: "deadline-end-refund", kind: "refund", label: "Deadline refund" },
  { prefix: "job-delete-refund", kind: "refund", label: "Job deletion refund" },
  { prefix: "rejection-refund", kind: "refund", label: "Rejection refund" },
  { prefix: "changes-refund", kind: "refund", label: "Changes refund" },
  { prefix: "job-cancel-refund", kind: "refund", label: "Job cancellation refund" },
  { prefix: "cancel-refund", kind: "refund", label: "Cancellation refund" },
  { prefix: "mod-rejection-refund", kind: "refund", label: "Moderator rejection refund" },
  { prefix: "ban-refund", kind: "refund", label: "Account restriction refund" },
  { prefix: "job-expired-refund", kind: "refund", label: "Job expiration refund" },
  { prefix: "dispute-refund", kind: "refund", label: "Dispute refund" },
];

const TYPE_DEFAULTS: Record<string, { kind: LedgerKind; label: string }> = {
  deposit: { kind: "deposit", label: "Deposit" },
  withdrawal: { kind: "withdrawal", label: "Withdrawal" },
  transfer_in: { kind: "transfer", label: "Transfer received" },
  transfer_out: { kind: "transfer", label: "Transfer sent" },
  refund: { kind: "refund", label: "Refund" },
  fee: { kind: "fee", label: "Platform fee" },
  adjustment: { kind: "adjustment", label: "Balance adjustment" },
  escrow_lock: { kind: "escrow", label: "Escrow funded" },
  escrow_hold: { kind: "escrow", label: "Escrow hold" },
  escrow_release: { kind: "escrow", label: "Escrow released" },
};

const DEBIT_TYPES = new Set(["withdrawal", "transfer_out", "escrow_lock", "escrow_hold", "escrow_release", "fee"]);
const DISPUTE_PREFIXES = new Set(["dispute-payout", "dispute-refund"]);

const round2 = (value: number) => Math.round(value * 100) / 100;

const MONTH_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function summarize(rows: TransactionHistoryEntry[]): TransactionHistoryTotals {
  const sum = (pick: (entry: TransactionHistoryEntry) => number | null) =>
    round2(rows.reduce((total, entry) => total + (pick(entry) ?? 0), 0));

  return {
    totalCount: rows.length,
    payoutCount: rows.filter((entry) => entry.typeKey === "payout").length,
    projectAmount: sum((entry) => entry.projectAmount),
    platformFees: sum((entry) => entry.platformFee),
    freelancerPayouts: sum((entry) => entry.freelancerPayout),
    escrowed: sum((entry) =>
      entry.typeKey === "escrow" && entry.direction === "debit" ? entry.amount : 0
    ),
    refunded: sum((entry) => (entry.typeKey === "refund" ? entry.amount : 0)),
  };
}

function findHashClass(hash: string) {
  let best: (typeof HASH_CLASSES)[number] | undefined;
  for (const candidate of HASH_CLASSES) {
    if (!hash.startsWith(`${candidate.prefix}-`)) continue;
    if (!best || candidate.prefix.length > best.prefix.length) best = candidate;
  }
  return best;
}

export async function buildTransactionHistory(
  options: TransactionHistoryOptions = {}
): Promise<TransactionHistory> {
  const from = options.from ?? null;
  const to = options.to ?? null;
  const fromTime = from ? from.getTime() : null;
  const toTime = to ? to.getTime() : null;

  const [transactions, wallets, users, jobs, disputes] = await Promise.all([
    storage.getAllTransactions(),
    storage.getAllWallets(),
    storage.getUsers(),
    storage.getJobs({}),
    storage.getDisputes(),
  ]);

  const walletById = new Map(wallets.map((wallet) => [wallet.id, wallet]));
  const userById = new Map(users.map((user) => [user.id, user]));
  const jobById = new Map(jobs.map((job) => [job.id, job]));
  const disputeById = new Map(disputes.map((dispute) => [dispute.id, dispute]));
  // Longest id first so `job-payment-<jobId>-<freelancerId>` matches the job
  // rather than a shorter id that happens to be a prefix.
  const jobIdsByLength = Array.from(jobById.keys()).sort((a, b) => b.length - a.length);
  const disputeIdsByLength = Array.from(disputeById.keys()).sort((a, b) => b.length - a.length);

  const jobIdCache = new Map<string, string | null>();
  const matchJobId = (remainder: string): string | null => {
    if (jobIdCache.has(remainder)) return jobIdCache.get(remainder)!;
    let found: string | null = null;
    for (const jobId of jobIdsByLength) {
      if (remainder === jobId || remainder.startsWith(`${jobId}-`)) {
        found = jobId;
        break;
      }
    }
    jobIdCache.set(remainder, found);
    return found;
  };
  const matchDispute = (remainder: string): Dispute | null => {
    for (const disputeId of disputeIdsByLength) {
      if (remainder === disputeId || remainder.startsWith(`${disputeId}-`)) {
        return disputeById.get(disputeId) ?? null;
      }
    }
    return null;
  };

  const parsed = transactions.map((tx: Transaction) => {
    const hash = tx.transactionHash || "";
    const hashClass = findHashClass(hash);
    let jobId: string | null = null;
    let dispute: Dispute | null = null;

    if (hashClass) {
      const remainder = hash.slice(hashClass.prefix.length + 1);
      if (DISPUTE_PREFIXES.has(hashClass.prefix)) {
        dispute = matchDispute(remainder);
        jobId = dispute?.jobId ?? null;
      } else {
        jobId = matchJobId(remainder);
      }
    }

    const fallback = TYPE_DEFAULTS[tx.type] ?? { kind: "other" as LedgerKind, label: tx.type.replace(/_/g, " ") };
    return {
      tx,
      kind: hashClass?.kind ?? fallback.kind,
      label: hashClass?.label ?? fallback.label,
      jobId,
      dispute,
    };
  });

  const payoutsPerJob = new Map<string, number>();
  const payoutsPerDispute = new Map<string, number>();
  for (const row of parsed) {
    if (row.kind !== "payout") continue;
    if (row.dispute) {
      payoutsPerDispute.set(row.dispute.id, (payoutsPerDispute.get(row.dispute.id) ?? 0) + 1);
    } else if (row.jobId) {
      payoutsPerJob.set(row.jobId, (payoutsPerJob.get(row.jobId) ?? 0) + 1);
    }
  }

  const jobFreelancerCache = new Map<string, JobFreelancer[]>();
  const getJobFreelancers = async (jobId: string): Promise<JobFreelancer[]> => {
    if (!jobFreelancerCache.has(jobId)) {
      jobFreelancerCache.set(jobId, await storage.getJobFreelancers(jobId));
    }
    return jobFreelancerCache.get(jobId)!;
  };

  const entries: TransactionHistoryEntry[] = [];

  for (const row of parsed) {
    const { tx } = row;
    const wallet = walletById.get(tx.walletId);
    const owner = wallet ? userById.get(wallet.userId) : undefined;
    const amount = round2(parseFloat(tx.usdAmount || tx.amount || "0") || 0);

    let projectAmount: number | null = null;
    let platformFee: number | null = null;
    let freelancerPayout: number | null = null;

    if (row.kind === "payout") {
      freelancerPayout = amount;

      // The pre-fee amount this payment drew from the project. The assigned
      // share is the exact figure; otherwise fall back to the job budget (or
      // dispute allocation) split across the freelancers who were paid.
      let gross: number | null = null;
      if (row.jobId && owner) {
        const record = (await getJobFreelancers(row.jobId)).find((jf) => jf.freelancerId === owner.id);
        const share = record ? parseFloat(record.shareAmount || "0") : 0;
        if (share > 0) gross = share;
      }
      if (gross === null && row.dispute) {
        const allocated = parseFloat(row.dispute.freelancerAmount || "0");
        const count = payoutsPerDispute.get(row.dispute.id) ?? 1;
        if (allocated > 0) gross = allocated / count;
      }
      if (gross === null && row.jobId) {
        const job = jobById.get(row.jobId);
        const count = payoutsPerJob.get(row.jobId) ?? 1;
        if (job) gross = parseFloat(job.budget || "0") / count;
      }
      if (gross === null) {
        gross = amount / getLevelPayout(owner?.level || 1);
      }

      // A payout can never exceed what the project put in for it.
      gross = round2(Math.max(gross, amount));
      projectAmount = gross;
      platformFee = round2(gross - amount);
    }

    const job = row.jobId ? jobById.get(row.jobId) : undefined;

    entries.push({
      id: tx.id,
      transactionId: tx.transactionHash || tx.id,
      date: tx.createdAt ? new Date(tx.createdAt).toISOString() : null,
      type: row.label,
      typeKey: row.kind,
      status: tx.status || "completed",
      direction: DEBIT_TYPES.has(tx.type) ? "debit" : "credit",
      amount,
      accountName: owner?.username || "Unknown account",
      accountRole: owner?.role || "",
      jobId: row.jobId,
      jobTitle: job?.title ?? null,
      // Only an escrow payment to a freelancer links back to the job it paid for.
      jobUrl: row.kind === "payout" && row.jobId ? `/jobs/${row.jobId}` : null,
      projectAmount,
      platformFee,
      freelancerPayout,
    });
  }

  // Entries are newest first; the range is applied afterwards so the fee split
  // above still sees every payment that belongs to a job.
  const filtered =
    fromTime === null && toTime === null
      ? entries
      : entries.filter((entry) => {
          if (!entry.date) return false;
          const time = new Date(entry.date).getTime();
          if (fromTime !== null && time < fromTime) return false;
          if (toTime !== null && time > toTime) return false;
          return true;
        });

  const months = new Map<string, TransactionHistoryEntry[]>();
  for (const entry of filtered) {
    if (!entry.date) continue;
    const month = entry.date.slice(0, 7);
    const bucket = months.get(month);
    if (bucket) bucket.push(entry);
    else months.set(month, [entry]);
  }

  const monthly: TransactionHistoryMonth[] = Array.from(months.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, rows]) => {
      const [year, monthNumber] = month.split("-");
      const label = `${MONTH_LABELS[Number(monthNumber) - 1] ?? month} ${year}`;
      return { month, label, ...summarize(rows) };
    });

  return {
    summary: summarize(filtered),
    monthly,
    entries: filtered,
  };
}
