"use client";

import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, ArrowRightLeft, Lock } from "lucide-react";
import {
  WrapperClient,
  type Network,
} from "@nebgov/sdk";
import { useWallet } from "../../lib/wallet-context";

interface WrapperState {
  wrappedBalance: bigint;
  delegatee: string | null;
  locked: boolean;
  unlockLedger: bigint;
}

export default function WrapPage() {
  const { publicKey, isConnected, connect, signTransaction } = useWallet();
  const [wrapperState, setWrapperState] = useState<WrapperState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"wrap" | "unwrap">("wrap");
  const [amount, setAmount] = useState("");
  const [delegatee, setDelegatee] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const envConfig = useMemo(() => {
    const wrapperAddress = process.env.NEXT_PUBLIC_WRAPPER_ADDRESS;
    const network = (process.env.NEXT_PUBLIC_NETWORK || "testnet") as Network;
    const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL;

    if (!wrapperAddress) return null;
    return { wrapperAddress, network, rpcUrl };
  }, []);

  const wrapperClient = useMemo(() => {
    if (!envConfig || !publicKey) return null;
    return new WrapperClient({
      wrapperAddress: envConfig.wrapperAddress,
      network: envConfig.network,
      ...(envConfig.rpcUrl ? { rpcUrl: envConfig.rpcUrl } : {}),
    });
  }, [envConfig, publicKey]);

  useEffect(() => {
    async function loadWrapperState() {
      if (!wrapperClient || !publicKey) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const balance = await wrapperClient.balanceOf(publicKey);
        const delegate = await wrapperClient.getDelegatee(publicKey);
        const lockInfo = await wrapperClient.getLockInfo(publicKey);

        setWrapperState({
          wrappedBalance: balance,
          delegatee: delegate,
          locked: lockInfo.locked,
          unlockLedger: lockInfo.unlockLedger,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load wrapper state");
      } finally {
        setLoading(false);
      }
    }

    void loadWrapperState();
  }, [wrapperClient, publicKey]);

  const handleWrap = async () => {
    if (!publicKey || !wrapperClient || !amount) {
      toast.error("Please connect wallet and enter amount");
      return;
    }

    setSubmitting(true);
    try {
      const amountBigInt = BigInt(Math.floor(Number(amount) * 1e7));
      const tx = await wrapperClient.wrap(publicKey, amountBigInt);
      const signedTx = await signTransaction(tx);
      toast.success("Wrap transaction submitted!");
      setAmount("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Wrap failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnwrap = async () => {
    if (!publicKey || !wrapperClient || !amount) {
      toast.error("Please connect wallet and enter amount");
      return;
    }

    setSubmitting(true);
    try {
      const amountBigInt = BigInt(Math.floor(Number(amount) * 1e7));
      const tx = await wrapperClient.unwrap(publicKey, amountBigInt);
      const signedTx = await signTransaction(tx);
      toast.success("Unwrap transaction submitted!");
      setAmount("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unwrap failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelegate = async () => {
    if (!publicKey || !wrapperClient || !delegatee) {
      toast.error("Please connect wallet and enter delegatee");
      return;
    }

    setSubmitting(true);
    try {
      const tx = await wrapperClient.delegate(publicKey, delegatee);
      const signedTx = await signTransaction(tx);
      toast.success("Delegation transaction submitted!");
      setDelegatee("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delegation failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (!envConfig) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-8">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
          <p className="font-semibold">Configuration Error</p>
          <p>Missing environment variable NEXT_PUBLIC_WRAPPER_ADDRESS.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Token Wrapper</h1>
        <p className="mt-2 text-gray-500 dark:text-gray-400">
          Wrap your tokens to gain voting power in governance.
        </p>
      </div>

      {!isConnected ? (
        <button
          onClick={connect}
          className="w-full px-4 py-3 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 transition"
        >
          Connect Wallet
        </button>
      ) : loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
        </div>
      ) : (
        <>
          {/* Wrapper State Display */}
          {wrapperState && (
            <div className="grid gap-4 md:grid-cols-3 mb-8">
              <div className="rounded-2xl border border-gray-200 bg-white p-6">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Wrapped Balance</p>
                <p className="mt-3 text-2xl font-bold text-gray-900">{(Number(wrapperState.wrappedBalance) / 1e7).toFixed(2)}</p>
              </div>
              <div className="rounded-2xl border border-gray-200 bg-white p-6">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Delegatee</p>
                <p className="mt-3 text-sm font-mono text-gray-700 truncate">
                  {wrapperState.delegatee ? `${wrapperState.delegatee.slice(0, 6)}...${wrapperState.delegatee.slice(-6)}` : "Not delegated"}
                </p>
              </div>
              <div className="rounded-2xl border border-gray-200 bg-white p-6">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Lock Status</p>
                <div className="mt-3 flex items-center gap-2">
                  {wrapperState.locked ? (
                    <>
                      <Lock className="w-5 h-5 text-red-600" />
                      <span className="text-sm font-semibold text-red-600">Locked</span>
                    </>
                  ) : (
                    <span className="text-sm font-semibold text-green-600">Unlocked</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Error Display */}
          {error && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700 mb-6">
              <p className="font-semibold">Error</p>
              <p>{error}</p>
            </div>
          )}

          {/* Wrap/Unwrap Forms */}
          <div className="grid gap-6 md:grid-cols-2 mb-8">
            {/* Wrap Form */}
            <div className="rounded-2xl border border-gray-200 bg-white p-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Wrap Tokens</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Amount</label>
                  <input
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    disabled={submitting}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent disabled:opacity-50"
                  />
                </div>
                <button
                  onClick={handleWrap}
                  disabled={submitting || !amount}
                  className="w-full px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50 transition flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Processing
                    </>
                  ) : (
                    "Wrap"
                  )}
                </button>
              </div>
            </div>

            {/* Unwrap Form */}
            <div className="rounded-2xl border border-gray-200 bg-white p-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Unwrap Tokens</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Amount</label>
                  <input
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    disabled={submitting}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent disabled:opacity-50"
                  />
                </div>
                <button
                  onClick={handleUnwrap}
                  disabled={submitting || !amount}
                  className="w-full px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50 transition flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Processing
                    </>
                  ) : (
                    "Unwrap"
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Delegate Form */}
          <div className="rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Delegate Voting Power</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Delegatee Address</label>
                <input
                  type="text"
                  value={delegatee}
                  onChange={(e) => setDelegatee(e.target.value)}
                  placeholder="G..."
                  disabled={submitting}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent disabled:opacity-50"
                />
              </div>
              <button
                onClick={handleDelegate}
                disabled={submitting || !delegatee}
                className="w-full px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50 transition flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Processing
                  </>
                ) : (
                  <>
                    <ArrowRightLeft className="w-4 h-4" />
                    Delegate
                  </>
                )}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
