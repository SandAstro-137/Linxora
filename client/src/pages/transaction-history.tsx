import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { format } from "date-fns";
import { Receipt, ShieldAlert, ArrowUpCircle, ArrowDownCircle, ExternalLink } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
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

interface TransactionHistoryResponse {
  summary: {
    totalCount: number;
    payoutCount: number;
    projectAmount: number;
    platformFees: number;
    freelancerPayouts: number;
    escrowed: number;
    refunded: number;
  };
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

export default function TransactionHistoryPage() {
  const { user } = useAuth();
  const [page, setPage] = useState(0);

  const canView = user?.role === "founder" || user?.role === "head_of_moderation";

  const { data, isLoading } = useQuery<TransactionHistoryResponse>({
    queryKey: ["/api/admin/transaction-history"],
    enabled: canView,
    staleTime: 0,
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

  if (isLoading) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const summary = data?.summary;
  const entries = data?.entries ?? [];
  const pageCount = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = entries.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);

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

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card data-testid="card-total-transactions">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Transactions</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{summary?.totalCount ?? 0}</div>
            <p className="text-xs text-muted-foreground">{summary?.payoutCount ?? 0} freelancer payments</p>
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
            <div className="text-2xl font-bold text-green-600">{money(summary?.platformFees ?? 0)}</div>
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

      <Card data-testid="card-transaction-ledger">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <div>
            <CardTitle>All Transactions</CardTitle>
            <CardDescription>
              {entries.length === 0
                ? "No transactions have been recorded yet"
                : `Showing ${currentPage * PAGE_SIZE + 1}–${Math.min(
                    (currentPage + 1) * PAGE_SIZE,
                    entries.length
                  )} of ${entries.length}`}
            </CardDescription>
          </div>
          {pageCount > 1 && (
            <div className="flex items-center gap-2">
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
            </div>
          )}
        </CardHeader>
        <CardContent>
          {entries.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Receipt className="w-12 h-12 mx-auto mb-2 opacity-50" />
              <p>No transactions yet</p>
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
    </div>
  );
}
