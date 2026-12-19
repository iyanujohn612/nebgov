"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Clock, ExternalLink, Loader2, AlertCircle } from "lucide-react";
import { useLedgerClock } from "../../lib/hooks/useLedgerClock";
import { backendFetch } from "../../lib/backend";

interface TimelockOperation {
  id: string;
  status: "pending" | "ready" | "done" | "cancelled" | "expired";
  readyLedger: number;
  expirationLedger: number;
  proposalId?: number;
  executionLedger?: number;
  batchId?: string;
}

interface TimelockStats {
  total: number;
  byStatus: Record<string, number>;
}

const STATUS_COLORS: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400",
  ready: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400",
  done: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400",
  cancelled: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300",
  expired: "bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-400",
};

function formatLedgerCountdown(currentLedger: number, targetLedger: number): string {
  const ledgerDiff = targetLedger - currentLedger;
  if (ledgerDiff <= 0) return "Now";
  const seconds = ledgerDiff * 5; // ~5 seconds per ledger
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function OperationSkeleton() {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-6 animate-pulse">
      <div className="h-4 bg-gray-200 rounded w-24 mb-2" />
      <div className="h-6 bg-gray-200 rounded w-32 mb-4" />
      <div className="grid grid-cols-2 gap-4">
        <div className="h-4 bg-gray-200 rounded" />
        <div className="h-4 bg-gray-200 rounded" />
      </div>
    </div>
  );
}

export default function TimelockPage() {
  const { currentLedger, isLoading: clockLoading } = useLedgerClock();
  const [operations, setOperations] = useState<TimelockOperation[]>([]);
  const [stats, setStats] = useState<TimelockStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<string | null>(null);

  useEffect(() => {
    async function loadOperations() {
      setLoading(true);
      setError(null);

      try {
        const response = await backendFetch("/timelock/operations", {
          method: "GET",
        });

        if (!response.ok) {
          throw new Error("Failed to fetch timelock operations");
        }

        const data = await response.json();
        const ops: TimelockOperation[] = Array.isArray(data) ? data : data.operations || [];

        setOperations(ops);

        // Calculate stats
        const byStatus = ops.reduce(
          (acc, op) => {
            acc[op.status] = (acc[op.status] || 0) + 1;
            return acc;
          },
          {} as Record<string, number>,
        );

        setStats({
          total: ops.length,
          byStatus,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load timelock operations");
      } finally {
        setLoading(false);
      }
    }

    void loadOperations();
  }, []);

  const filteredOperations = useMemo(() => {
    if (!selectedStatus) return operations;
    return operations.filter((op) => op.status === selectedStatus);
  }, [operations, selectedStatus]);

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Timelock Operations</h1>
        <p className="mt-2 text-gray-500 dark:text-gray-400 max-w-2xl">
          Browse queued governance operations, their status, and execution timeline.
        </p>
      </div>

      {error && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700 mb-6 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-semibold">Unable to load operations</p>
            <p>{error}</p>
          </div>
        </div>
      )}

      {loading || clockLoading ? (
        <div className="space-y-4">
          <OperationSkeleton />
          <OperationSkeleton />
          <OperationSkeleton />
        </div>
      ) : (
        <>
          {/* Stats */}
          {stats && (
            <div className="grid gap-4 md:grid-cols-5 mb-8">
              <div className="rounded-2xl border border-gray-200 bg-white p-6">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Total</p>
                <p className="mt-3 text-3xl font-bold text-gray-900">{stats.total}</p>
              </div>
              {Object.entries(stats.byStatus).map(([status, count]) => (
                <button
                  key={status}
                  onClick={() => setSelectedStatus(selectedStatus === status ? null : status)}
                  className={`rounded-2xl border p-6 text-left transition-all ${
                    selectedStatus === status
                      ? "border-indigo-500 bg-indigo-50"
                      : "border-gray-200 bg-white hover:border-indigo-300"
                  }`}
                >
                  <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide capitalize">{status}</p>
                  <p className={`mt-3 text-3xl font-bold ${selectedStatus === status ? "text-indigo-600" : "text-gray-900"}`}>
                    {count}
                  </p>
                </button>
              ))}
            </div>
          )}

          {/* Operations List */}
          {filteredOperations.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-gray-300 bg-white/80 p-10 text-center">
              <Clock className="w-12 h-12 text-gray-300 mx-auto mb-4" />
              <p className="text-xl font-semibold text-gray-900">No operations found</p>
              <p className="mt-2 text-gray-500">
                {selectedStatus ? `No ${selectedStatus} operations available.` : "No timelock operations queued."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredOperations.map((op) => (
                <div
                  key={op.id}
                  className="rounded-2xl border border-gray-200 bg-white p-6 hover:shadow-md transition-shadow"
                >
                  <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-3 mb-3">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${
                            STATUS_COLORS[op.status] || "bg-gray-100 text-gray-800"
                          }`}
                        >
                          {op.status}
                        </span>
                        {op.id && <p className="text-sm text-gray-500">Op ID: {op.id.slice(0, 8)}...</p>}
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
                        {op.readyLedger && (
                          <div>
                            <p className="text-xs uppercase tracking-wide text-gray-400">Ready in</p>
                            <p className="mt-1 text-sm font-semibold text-gray-900 flex items-center gap-2">
                              <Clock className="w-4 h-4" />
                              {formatLedgerCountdown(currentLedger, op.readyLedger)}
                            </p>
                          </div>
                        )}
                        {op.expirationLedger && (
                          <div>
                            <p className="text-xs uppercase tracking-wide text-gray-400">Expires in</p>
                            <p className="mt-1 text-sm font-semibold text-gray-900 flex items-center gap-2">
                              <Clock className="w-4 h-4" />
                              {formatLedgerCountdown(currentLedger, op.expirationLedger)}
                            </p>
                          </div>
                        )}
                        {op.proposalId && (
                          <div>
                            <p className="text-xs uppercase tracking-wide text-gray-400">Proposal</p>
                            <p className="mt-1 text-sm font-semibold text-indigo-600">
                              <Link href={`/proposals/${op.proposalId}`} className="hover:underline">
                                #{op.proposalId}
                              </Link>
                            </p>
                          </div>
                        )}
                      </div>

                      {op.batchId && (
                        <div className="mt-4 p-3 bg-gray-50 rounded-lg">
                          <p className="text-xs uppercase tracking-wide text-gray-400">Batch Dependency</p>
                          <p className="mt-1 text-sm font-mono text-gray-700">{op.batchId}</p>
                        </div>
                      )}
                    </div>

                    <div className="flex gap-2">
                      {op.proposalId && (
                        <Link
                          href={`/proposal/${op.proposalId}`}
                          className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition"
                        >
                          View Proposal <ExternalLink className="w-4 h-4" />
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
