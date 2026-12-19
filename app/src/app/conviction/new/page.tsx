"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { ConvictionVotingClient } from "@nebgov/sdk";
import { Loader2 } from "lucide-react";
import { readGovernorConfig } from "../../../lib/nebgov-env";
import { encodeCalldata } from "../../../lib/treasury-calldata";
import { useWallet } from "../../../lib/wallet-context";

const TOKEN_ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;

interface ProposalInput {
  token: string;
  recipient: string;
  amount: string;
}

export default function ConvictionNewProposalPage() {
  const t = useTranslations("conviction");
  const tWizard = useTranslations("wizard");
  const wallet = useWallet();
  const [input, setInput] = useState<ProposalInput>({ token: "", recipient: "", amount: "" });
  const [requiredThreshold, setRequiredThreshold] = useState<bigint | null>(null);
  const [currentConviction, setCurrentConviction] = useState<bigint>(0n);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const client = useMemo(() => {
    const config = readGovernorConfig();
    if (!config?.convictionVotingAddress) return null;
    return new ConvictionVotingClient(config);
  }, []);

  const isValidInput = useCallback(() => {
    const amount = BigInt(input.amount || "0");
    return (
      TOKEN_ADDRESS_PATTERN.test(input.token) &&
      TOKEN_ADDRESS_PATTERN.test(input.recipient) &&
      amount > 0n &&
      input.token !== input.recipient
    );
  }, [input]);

  useEffect(() => {
    if (!client || !isValidInput()) {
      setRequiredThreshold(null);
      setCurrentConviction(0n);
      return;
    }

    setLoading(true);
    const amount = BigInt(input.amount);
    client
      .getRequiredThreshold(amount)
      .then((threshold) => {
        setRequiredThreshold(threshold);
      })
      .catch((err) => {
        console.error("Failed to fetch required threshold:", err);
        setRequiredThreshold(null);
      })
      .finally(() => setLoading(false));
  }, [client, input, isValidInput]);

  const handleSubmit = useCallback(async () => {
    if (!client || !wallet.address || !isValidInput()) {
      toast.error(tWizard("validation.required"));
      return;
    }

    setSubmitting(true);
    try {
      const amount = BigInt(input.amount);
      const calldata = encodeCalldata([
        { type: "address", value: input.token },
        { type: "address", value: input.recipient },
        { type: "i128", value: amount.toString() },
      ]);

      await wallet.sign({
        contract: client.address,
        method: "create_proposal",
        args: [
          { type: "address", value: wallet.address },
          { type: "address", value: client.address },
          { type: "string", value: "transfer" },
          { type: "bytes", value: calldata },
          { type: "i128", value: amount.toString() },
        ],
      });

      toast.success(t("proposalCreated"));
      setInput({ token: "", recipient: "", amount: "" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tWizard("error"));
      console.error("Proposal submission failed:", err);
    } finally {
      setSubmitting(false);
    }
  }, [client, wallet, input, isValidInput, t, tWizard]);

  if (!wallet.address) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-900/20">
          <p className="text-amber-800 dark:text-amber-200">{tWizard("walletRequired")}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <Link href="/conviction" className="text-indigo-600 hover:text-indigo-700 mb-6 inline-block">
        ← {t("backToProposals")}
      </Link>

      <h1 className="text-3xl font-bold mb-8">{t("newProposal")}</h1>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="space-y-6"
      >
        <div>
          <label className="block text-sm font-medium mb-2">{t("tokenAddress")}</label>
          <input
            type="text"
            placeholder="G..."
            value={input.token}
            onChange={(e) => setInput({ ...input, token: e.target.value.trim() })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg dark:border-slate-600 dark:bg-slate-800"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">{t("recipientAddress")}</label>
          <input
            type="text"
            placeholder="G..."
            value={input.recipient}
            onChange={(e) => setInput({ ...input, recipient: e.target.value.trim() })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg dark:border-slate-600 dark:bg-slate-800"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">{t("amount")}</label>
          <input
            type="number"
            placeholder="0"
            value={input.amount}
            onChange={(e) => setInput({ ...input, amount: e.target.value })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg dark:border-slate-600 dark:bg-slate-800"
            step="1"
            min="0"
          />
        </div>

        {isValidInput() && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-900 dark:bg-indigo-900/20">
            {loading ? (
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <p>{tWizard("loadingThreshold")}</p>
              </div>
            ) : requiredThreshold !== null ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("requiredThreshold")}</p>
                <p className="text-lg font-bold text-indigo-600">{requiredThreshold.toString()}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">{t("thresholdInfo")}</p>
              </div>
            ) : null}
          </div>
        )}

        <button
          type="submit"
          disabled={!isValidInput() || loading || submitting}
          className="w-full px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {submitting ? tWizard("submitting") : tWizard("submit")}
        </button>
      </form>
    </main>
  );
}
