"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { OptimisticGovernorClient } from "@nebgov/sdk";
import { Loader2, X } from "lucide-react";
import { readGovernorConfig } from "../../../lib/nebgov-env";
import { calldataArgRowToScVal, newArgRow, type CalldataArgRow } from "../../../lib/treasury-calldata";
import { useWallet } from "../../../lib/wallet-context";

const ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;

interface ProposalInput {
  target: string;
  fnName: string;
  args: CalldataArgRow[];
  bondAmount: string;
}

export default function OptimisticNewProposalPage() {
  const t = useTranslations("optimistic");
  const tWizard = useTranslations("wizard");
  const wallet = useWallet();
  const [input, setInput] = useState<ProposalInput>({
    target: "",
    fnName: "",
    args: [],
    bondAmount: "",
  });
  const [bondToken, setBondToken] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const client = useMemo(() => {
    const config = readGovernorConfig();
    if (!config?.optimisticGovernorAddress) return null;
    return new OptimisticGovernorClient(config);
  }, []);

  useEffect(() => {
    if (!client) return;
    client
      .getConfig()
      .then((config) => {
        setBondToken(config.votesToken);
      })
      .catch(() => setBondToken(""));
  }, [client]);

  const isValidInput = useCallback(() => {
    const bondAmount = BigInt(input.bondAmount || "0");
    return (
      ADDRESS_PATTERN.test(input.target) &&
      input.fnName.trim().length > 0 &&
      bondAmount > 0n &&
      ADDRESS_PATTERN.test(bondToken)
    );
  }, [input, bondToken]);

  const handleAddArg = useCallback(() => {
    setInput((prev) => ({
      ...prev,
      args: [...prev.args, newArgRow()],
    }));
  }, []);

  const handleRemoveArg = useCallback((index: number) => {
    setInput((prev) => ({
      ...prev,
      args: prev.args.filter((_, i) => i !== index),
    }));
  }, []);

  const handleUpdateArg = useCallback((index: number, field: string, value: string) => {
    setInput((prev) => {
      const updated = [...prev.args];
      updated[index] = { ...updated[index], [field]: value };
      return { ...prev, args: updated };
    });
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!client || !wallet.address || !isValidInput()) {
      toast.error(tWizard("validation.required"));
      return;
    }

    setSubmitting(true);
    try {
      const args = input.args.map((arg) => calldataArgRowToScVal(arg));
      const bondAmount = BigInt(input.bondAmount);

      await wallet.sign({
        contract: client.address,
        method: "propose_with_sign",
        args: [
          { type: "address", value: wallet.address },
          { type: "address", value: input.target },
          { type: "string", value: input.fnName },
          { type: "array", value: args },
          { type: "address", value: bondToken },
          { type: "i128", value: bondAmount.toString() },
        ],
      });

      toast.success(t("proposalCreated"));
      setInput({ target: "", fnName: "", args: [], bondAmount: "" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tWizard("error"));
      console.error("Proposal submission failed:", err);
    } finally {
      setSubmitting(false);
    }
  }, [client, wallet, input, isValidInput, bondToken, t, tWizard]);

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
      <Link href="/optimistic" className="text-indigo-600 hover:text-indigo-700 mb-6 inline-block">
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
          <label className="block text-sm font-medium mb-2">{t("targetContract")}</label>
          <input
            type="text"
            placeholder="G..."
            value={input.target}
            onChange={(e) => setInput({ ...input, target: e.target.value.trim() })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg dark:border-slate-600 dark:bg-slate-800"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">{t("functionName")}</label>
          <input
            type="text"
            placeholder="e.g., transfer"
            value={input.fnName}
            onChange={(e) => setInput({ ...input, fnName: e.target.value })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg dark:border-slate-600 dark:bg-slate-800"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="block text-sm font-medium">{tWizard("arguments")}</label>
            <button
              type="button"
              onClick={handleAddArg}
              className="text-sm px-2 py-1 bg-slate-200 dark:bg-slate-700 rounded hover:bg-slate-300 dark:hover:bg-slate-600"
            >
              {tWizard("addArgument")}
            </button>
          </div>

          <div className="space-y-3">
            {input.args.map((arg, idx) => (
              <div key={idx} className="flex gap-2 items-start">
                <select
                  value={arg.type}
                  onChange={(e) => handleUpdateArg(idx, "type", e.target.value)}
                  className="px-2 py-2 border border-slate-300 rounded dark:border-slate-600 dark:bg-slate-800"
                >
                  <option value="string">String</option>
                  <option value="address">Address</option>
                  <option value="i128">Int128</option>
                  <option value="u128">UInt128</option>
                </select>
                <input
                  type="text"
                  placeholder="Value"
                  value={arg.value}
                  onChange={(e) => handleUpdateArg(idx, "value", e.target.value)}
                  className="flex-1 px-3 py-2 border border-slate-300 rounded dark:border-slate-600 dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveArg(idx)}
                  className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">{t("bondAmount")}</label>
          <input
            type="number"
            placeholder="0"
            value={input.bondAmount}
            onChange={(e) => setInput({ ...input, bondAmount: e.target.value })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg dark:border-slate-600 dark:bg-slate-800"
            step="1"
            min="0"
          />
          {bondToken && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {t("bondToken")}: {bondToken.slice(0, 8)}...
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={!isValidInput() || submitting}
          className="w-full px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {submitting ? tWizard("submitting") : tWizard("submit")}
        </button>
      </form>
    </main>
  );
}
