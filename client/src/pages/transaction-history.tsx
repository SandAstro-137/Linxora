import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  format,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  startOfMonth,
  startOfQuarter,
  startOfYear,
  subMonths,
  subQuarters,
  subYears,
} from "date-fns";
import {
  Receipt,
  ShieldAlert,
  ArrowUpCircle,
  ArrowDownCircle,
  ExternalLink,
  Download,
  Filter,
  Landmark,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/lib/auth-context";

interface TransactionHistoryEntry {
  id: string;
  transactionId: string;
  date: string | null;
  type: string;
  typeKey: string;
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

interface TransactionHistoryTotals {
  totalCount: number;
  payoutCount: number;
  projectAmount: number;
  platformFees: number;
  freelancerPayouts: number;
  escrowed: number;
  refunded: number;
}

interface TransactionHistoryMonth extends TransactionHistoryTotals {
  month: string;
  label: string;
}

interface TransactionHistoryResponse {
  summary: TransactionHistoryTotals;
  monthly: TransactionHistoryMonth[];
  entries: TransactionHistoryEntry[];
}

const PAGE_SIZE = 50;

const money = (value: number | null | undefined) =>
  value === null || value === undefined
    ? "—"
    : value.toLocaleString("en-US", { style: "currency", currency: "USD" });

const statusClass = (status: string) => {
  const normalized = status.toLowerCase();
  if (["completed", "paid", "released", "success"].includes(normalized)) {
    return "bg-green-500/10 text-green-700 dark:text-green-400";
  }
  if (["pending", "processing", "queued", "in_progress"].includes(normalized)) {
    return "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400";
  }
  if (["failed", "rejected", "cancelled"].includes(normalized)) {
    return "bg-destructive/10 text-destructive";
  }
  return "";
};

// A date input yields `yyyy-MM-dd`, which `new Date(string)` reads as UTC and
// would shift a day back in western timezones. Parse the parts as local time so
// a filter matches the dates shown in the table.
const parseDateInput = (value: string): Date | null => {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
};

const endOfDay = (date: Date) => {
  const copy = new Date(date);
  copy.setHours(23, 59, 59, 999);
  return copy;
};

const today = new Date();
const CURRENT_YEAR = today.getFullYear();

const presetRange = (preset: string): { from: Date; to: Date } | null => {
  switch (preset) {
    case "this_month":
      return { from: startOfMonth(today), to: endOfMonth(today) };
    case "last_month": {
      const month = subMonths(today, 1);
      return { from: startOfMonth(month), to: endOfMonth(month) };
    }
    case "this_quarter":
      return { from: startOfQuarter(today), to: endOfQuarter(today) };
    case "last_quarter": {
      const quarter = subQuarters(today, 1);
      return { from: startOfQuarter(quarter), to: endOfQuarter(quarter) };
    }
    case "last_year": {
      const year = subYears(today, 1);
      return { from: startOfYear(year), to: endOfYear(year) };
    }
    default: {
      if (preset.startsWith("tax_year:")) {
        const year = Number(preset.slice("tax_year:".length));
        if (!Number.isFinite(year)) return null;
        // A filing year runs from April 16 to April 15 of the next calendar
        // year, and is named by the year it starts in: tax year 2026 covers
        // April 16, 2026 up to and including April 15, 2027.
        return { from: new Date(year, 3, 16), to: endOfDay(new Date(year + 1, 3, 15)) };
      }
      return null;
    }
  }
};

// Five filing years is enough for a tax deadline without an endless menu.
const TAX_YEARS = Array.from({ length: 5 }, (_, index) => CURRENT_YEAR - index);

const taxYearLabel = (year: number) => `Tax year ${year}/${String(year + 1).slice(-2)}`;

const downloadCsv = (filename: string, rows: (string | number | null)[][]) => {
  const escapeCell = (cell: string | number | null) => {
    const text = cell === null ? "" : String(cell);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = rows.map((row) => row.map(escapeCell).join(",")).join("\r\n");
  // The BOM keeps Excel from mangling the UTF-8 headings.
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export default function TransactionHistoryPage() {
  const { user } = useAuth();
  const [page, setPage] = useState(0);
  const [preset, setPreset] = useState("all");
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");

  const canView = user?.role === "founder" || user?.role === "head_of_moderation";

  const fromDate = fromInput ? parseDateInput(fromInput) : null;
  const toDateValue = toInput ? parseDateInput(toInput) : null;
  const toDate = toDateValue ? endOfDay(toDateValue) : null;
  const invalidRange = Boolean(fromDate && toDate && fromDate > toDate);

  const fromIso = fromDate ? fromDate.toISOString() : null;
  const toIso = toDate ? toDate.toISOString() : null;

  const applyPreset = (value: string) => {
    setPreset(value);
    setPage(0);
    // "Custom range" keeps whatever is typed so it can be nudged by hand.
    if (value === "custom") return;
    const range = presetRange(value);
    setFromInput(range ? format(range.from, "yyyy-MM-dd") : "");
    setToInput(range ? format(range.to, "yyyy-MM-dd") : "");
  };

  const editDate = (which: "from" | "to", value: string) => {
    setPreset("custom");
    setPage(0);
    if (which === "from") setFromInput(value);
    else setToInput(value);
  };

  const { data, isLoading } = useQuery<TransactionHistoryResponse>({
    queryKey: ["/api/admin/transaction-history", fromIso, toIso],
    enabled: canView && !invalidRange,
    staleTime: 0,
    queryFn: async () => {
      const params = new URLSearchParams();
      if (fromIso) params.set("from", fromIso);
      if (toIso) params.set("to", toIso);
      const search = params.toString();
      const res = await fetch(`/api/admin/transaction-history${search ? `?${search}` : ""}`, {
        credentials: "include",
      });
      if (!res.ok) {
        throw new Error(`${res.status}: ${await res.text()}`);
      }
      return res.json();
    },
  });

  if (!canView) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <Card>
          <CardContent className="p-6 text-center">
            <ShieldAlert className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
            <p className="text-muted-foreground">
              This page is only accessible to the Founder and the Head of Moderation
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const rangeLabel = (() => {
    if (fromDate && toDate) {
      return `${format(fromDate, "MMM d, yyyy")} – ${format(toDate, "MMM d, yyyy")}`;
    }
    if (fromDate) return `Since ${format(fromDate, "MMM d, yyyy")}`;
    if (toDate) return `Through ${format(toDate, "MMM d, yyyy")}`;
    return "All time";
  })();

  const summary = data?.summary;
  const monthly = data?.monthly ?? [];
  const entries = data?.entries ?? [];
  const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = entries.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);
  const fileStamp = fromInput || toInput ? `${fromInput || "start"}_${toInput || "today"}` : "all-time";

  const exportTransactions = () => {
    downloadCsv(`linxova-transactions-${fileStamp}.csv`, [
      [
        "Date",
        "Time",
        "Transaction ID",
        "Type",
        "Status",
        "Account",
        "Role",
        "Project Amount (USD)",
        "Platform Fee (USD)",
        "Freelancer Payout (USD)",
        "Wallet Amount (USD)",
        "Direction",
        "Job ID",
        "Job Title",
      ],
      ...entries.map((entry) => [
        entry.date ? format(new Date(entry.date), "yyyy-MM-dd") : "",
        entry.date ? format(new Date(entry.date), "HH:mm") : "",
        entry.transactionId,
        entry.type,
        entry.status,
        entry.accountName,
        entry.accountRole,
        entry.projectAmount,
        entry.platformFee,
        entry.freelancerPayout,
        entry.amount,
        entry.direction,
        entry.jobId,
        entry.jobTitle,
      ]),
    ]);
  };

  const exportTaxSummary = () => {
    downloadCsv(`linxova-tax-summary-${fileStamp}.csv`, [
      [
        "Period",
        "Transactions",
        "Project Amount (USD)",
        "Platform Fees (USD)",
        "Freelancer Payouts (USD)",
        "Escrow Funded (USD)",
        "Refunds (USD)",
      ],
      ...monthly.map((month) => [
        month.label,
        month.totalCount,
        month.projectAmount,
        month.platformFees,
        month.freelancerPayouts,
        month.escrowed,
        month.refunded,
      ]),
      [
        "Total",
        summary?.totalCount ?? 0,
        summary?.projectAmount ?? 0,
        summary?.platformFees ?? 0,
        summary?.freelancerPayouts ?? 0,
        summary?.escrowed ?? 0,
        summary?.refunded ?? 0,
      ],
    ]);
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-3">
        <Receipt className="w-8 h-8 text-primary" />
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-transaction-history-title">
            Transaction History
          </h1>
          <p className="text-muted-foreground">
            Every transaction on Linxova, newest first, with the job and fee split behind each payment
          </p>
        </div>
      </div>

      <Card data-testid="card-date-filter">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <Label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Filter className="w-3.5 h-3.5" />
                Period
              </Label>
              <Select value={preset} onValueChange={applyPreset}>
                <SelectTrigger className="w-[230px]" data-testid="select-date-preset">
                  <SelectValue placeholder="All time" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All time</SelectItem>
                  <SelectItem value="this_month">This month</SelectItem>
                  <SelectItem value="last_month">Last month</SelectItem>
                  <SelectItem value="this_quarter">This quarter</SelectItem>
                  <SelectItem value="last_quarter">Last quarter</SelectItem>
                  {TAX_YEARS.map((year) => (
                    <SelectItem key={year} value={`tax_year:${year}`}>
                      {taxYearLabel(year)}
                    </SelectItem>
                  ))}
                  <SelectItem value="custom">Custom range</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="history-from" className="text-xs text-muted-foreground">
                From
              </Label>
              <Input
                id="history-from"
                type="date"
                className="w-[170px]"
                value={fromInput}
                max={toInput || undefined}
                onChange={(event) => editDate("from", event.target.value)}
                data-testid="input-date-from"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="history-to" className="text-xs text-muted-foreground">
                To
              </Label>
              <Input
                id="history-to"
                type="date"
                className="w-[170px]"
                value={toInput}
                min={fromInput || undefined}
                onChange={(event) => editDate("to", event.target.value)}
                data-testid="input-date-to"
              />
            </div>
            {(fromInput || toInput) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => applyPreset("all")}
                data-testid="button-clear-date-filter"
              >
                Clear
              </Button>
            )}
            <p className="ml-auto text-sm text-muted-foreground">
              Showing <span className="font-medium text-foreground">{rangeLabel}</span>
            </p>
          </div>
          {invalidRange && (
            <p className="mt-3 text-sm text-destructive">
              The start date must be on or before the end date.
            </p>
          )}
        </CardContent>
      </Card>

      {isLoading ? (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
          <Skeleton className="h-96 w-full" />
        </>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card data-testid="card-total-transactions">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Transactions</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{summary?.totalCount ?? 0}</div>
                <p className="text-xs text-muted-foreground">
                  {summary?.payoutCount ?? 0} freelancer payments
                </p>
              </CardContent>
            </Card>
            <Card data-testid="card-project-volume">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Project Amount</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{money(summary?.projectAmount ?? 0)}</div>
                <p className="text-xs text-muted-foreground">Paid from escrow, before fees</p>
              </CardContent>
            </Card>
            <Card data-testid="card-platform-fees">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Platform Fees</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-green-600">
                  {money(summary?.platformFees ?? 0)}
                </div>
                <p className="text-xs text-muted-foreground">Kept by Linxova on those payments</p>
              </CardContent>
            </Card>
            <Card data-testid="card-freelancer-payouts">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Freelancer Payouts</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{money(summary?.freelancerPayouts ?? 0)}</div>
                <p className="text-xs text-muted-foreground">
                  {money(summary?.escrowed ?? 0)} escrowed · {money(summary?.refunded ?? 0)} refunded
                </p>
              </CardContent>
            </Card>
          </div>

          <Card data-testid="card-tax-summary">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Landmark className="w-5 h-5 text-primary" />
                  Tax Summary
                </CardTitle>
                <CardDescription>
                  Month-by-month totals for {rangeLabel}. Amounts are raw USD figures so a
                  spreadsheet can total them.
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={exportTaxSummary}
                disabled={monthly.length === 0}
                data-testid="button-export-tax-summary"
              >
                <Download className="w-4 h-4 mr-2" />
                Export summary CSV
              </Button>
            </CardHeader>
            <CardContent>
              {monthly.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  No transactions in the selected period
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Period</TableHead>
                        <TableHead className="text-right">Transactions</TableHead>
                        <TableHead className="text-right">Project Amount</TableHead>
                        <TableHead className="text-right">Platform Fees</TableHead>
                        <TableHead className="text-right">Freelancer Payouts</TableHead>
                        <TableHead className="text-right">Escrow Funded</TableHead>
                        <TableHead className="text-right">Refunds</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {monthly.map((month) => (
                        <TableRow key={month.month} data-testid={`row-month-${month.month}`}>
                          <TableCell className="whitespace-nowrap text-sm font-medium">
                            {month.label}
                          </TableCell>
                          <TableCell className="text-right text-sm">{month.totalCount}</TableCell>
                          <TableCell className="text-right text-sm whitespace-nowrap">
                            {money(month.projectAmount)}
                          </TableCell>
                          <TableCell className="text-right text-sm whitespace-nowrap text-green-600">
                            {money(month.platformFees)}
                          </TableCell>
                          <TableCell className="text-right text-sm whitespace-nowrap">
                            {money(month.freelancerPayouts)}
                          </TableCell>
                          <TableCell className="text-right text-sm whitespace-nowrap">
                            {money(month.escrowed)}
                          </TableCell>
                          <TableCell className="text-right text-sm whitespace-nowrap">
                            {money(month.refunded)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell className="text-sm font-semibold">Total</TableCell>
                        <TableCell className="text-right text-sm font-semibold">
                          {summary?.totalCount ?? 0}
                        </TableCell>
                        <TableCell className="text-right text-sm font-semibold whitespace-nowrap">
                          {money(summary?.projectAmount ?? 0)}
                        </TableCell>
                        <TableCell className="text-right text-sm font-semibold whitespace-nowrap text-green-600">
                          {money(summary?.platformFees ?? 0)}
                        </TableCell>
                        <TableCell className="text-right text-sm font-semibold whitespace-nowrap">
                          {money(summary?.freelancerPayouts ?? 0)}
                        </TableCell>
                        <TableCell className="text-right text-sm font-semibold whitespace-nowrap">
                          {money(summary?.escrowed ?? 0)}
                        </TableCell>
                        <TableCell className="text-right text-sm font-semibold whitespace-nowrap">
                          {money(summary?.refunded ?? 0)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card data-testid="card-transaction-ledger">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <div>
                <CardTitle>All Transactions</CardTitle>
                <CardDescription>
                  {entries.length === 0
                    ? "No transactions have been recorded for this period"
                    : `Showing ${currentPage * PAGE_SIZE + 1}–${Math.min(
                        (currentPage + 1) * PAGE_SIZE,
                        entries.length
                      )} of ${entries.length}`}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {pageCount > 1 && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(Math.max(0, currentPage - 1))}
                      disabled={currentPage === 0}
                      data-testid="button-prev-page"
                    >
                      Previous
                    </Button>
                    <span className="text-sm text-muted-foreground">
                      Page {currentPage + 1} of {pageCount}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
                      disabled={currentPage >= pageCount - 1}
                      data-testid="button-next-page"
                    >
                      Next
                    </Button>
                  </>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={exportTransactions}
                  disabled={entries.length === 0}
                  data-testid="button-export-transactions"
                >
                  <Download className="w-4 h-4 mr-2" />
                  Export CSV
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {entries.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <Receipt className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>No transactions in this period</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Transaction ID</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Account</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead className="text-right">Project Amount</TableHead>
                        <TableHead className="text-right">Platform Fee</TableHead>
                        <TableHead className="text-right">Freelancer Payout</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Job</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visible.map((entry) => (
                        <TableRow key={entry.id} data-testid={`row-transaction-${entry.id}`}>
                          <TableCell className="whitespace-nowrap text-sm">
                            {entry.date ? format(new Date(entry.date), "MMM d, yyyy h:mm a") : "—"}
                          </TableCell>
                          <TableCell>
                            <span
                              className="font-mono text-xs block max-w-[220px] truncate"
                              title={entry.transactionId}
                            >
                              {entry.transactionId}
                            </span>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              {entry.direction === "credit" ? (
                                <ArrowDownCircle className="w-4 h-4 text-green-600 shrink-0" />
                              ) : (
                                <ArrowUpCircle className="w-4 h-4 text-blue-600 shrink-0" />
                              )}
                              <span className="text-sm">{entry.type}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <p className="text-sm">{entry.accountName}</p>
                            {entry.accountRole && (
                              <p className="text-xs text-muted-foreground capitalize">
                                {entry.accountRole.replace(/_/g, " ")}
                              </p>
                            )}
                          </TableCell>
                          <TableCell
                            className={`text-right font-medium whitespace-nowrap ${
                              entry.direction === "credit" ? "text-green-600" : "text-foreground"
                            }`}
                          >
                            {entry.direction === "credit" ? "+" : "−"}
                            {money(entry.amount)}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {money(entry.projectAmount)}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {money(entry.platformFee)}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {money(entry.freelancerPayout)}
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary" className={statusClass(entry.status)}>
                              {entry.status}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {entry.jobUrl ? (
                              <Link
                                href={entry.jobUrl}
                                className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                                data-testid={`link-job-${entry.id}`}
                              >
                                {entry.jobTitle || "View job"}
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            ) : entry.jobTitle ? (
                              <span className="text-sm text-muted-foreground">{entry.jobTitle}</span>
                            ) : (
                              <span className="text-sm text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
