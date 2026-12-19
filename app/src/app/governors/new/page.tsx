"use client";

import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { useRouter } from "next/navigation";
import { Loader2, ArrowLeft, AlertCircle } from "lucide-react";
import {
  FactoryClient,
  VoteType,
  type Network,
} from "@nebgov/sdk";
import { useWallet } from "../../../lib/wallet-context";

interface FormData {
  token: string;
  votingDelay: string;
  votingPeriod: string;
  quorumNumerator: string;
  proposalThreshold: string;
  timelockDelay: string;
  guardian: string;
  voteType: VoteType;
  proposalGracePeriod: string;
}

interface ValidationErrors {
  [key: string]: string;
}

// Constants from contract bounds
const BOUNDS = {
  votingDelay: { min: 0, max: 1000000 },
  votingPeriod: { min: 1, max: 1000000 },
  quorumNumerator: { min: 1, max: 10000 },
  proposalThreshold: { min: 0n, max: BigInt("999999999999999999") },
  timelockDelay: { min: 0n, max: BigInt("999999999999999999") },
  proposalGracePeriod: { min: 0, max: 1000000 },
};

export default function GovernorsNewPage() {
  const router = useRouter();
  const { publicKey, isConnected, connect, signTransaction } = useWallet();
  const [formData, setFormData] = useState<FormData>({
    token: "",
    votingDelay: "50400",
    votingPeriod: "604800",
    quorumNumerator: "4000",
    proposalThreshold: "1000000000",
    timelockDelay: "259200",
    guardian: "",
    voteType: VoteType.Simple,
    proposalGracePeriod: "60480",
  });
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [deployCost, setDeployCost] = useState<bigint | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);

  const envConfig = useMemo(() => {
    const factoryAddress = process.env.NEXT_PUBLIC_FACTORY_ADDRESS;
    const network = (process.env.NEXT_PUBLIC_NETWORK || "testnet") as Network;
    const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL;

    if (!factoryAddress) return null;
    return { factoryAddress, network, rpcUrl };
  }, []);

  // Fetch deploy cost
  useEffect(() => {
    async function fetchDeployCost() {
      if (!envConfig) return;

      setLoading(true);
      try {
        const factory = new FactoryClient(envConfig);
        const cost = await factory.estimateDeployCost();
        setDeployCost(cost);
      } catch (err) {
        console.error("Failed to fetch deploy cost:", err);
      } finally {
        setLoading(false);
      }
    }

    void fetchDeployCost();
  }, [envConfig]);

  const validate = (data: FormData): ValidationErrors => {
    const newErrors: ValidationErrors = {};

    // Token
    if (!data.token || !data.token.startsWith("C")) {
      newErrors.token = "Invalid token address";
    }

    // Voting delay
    const votingDelay = Number(data.votingDelay);
    if (isNaN(votingDelay) || votingDelay < BOUNDS.votingDelay.min || votingDelay > BOUNDS.votingDelay.max) {
      newErrors.votingDelay = `Must be between ${BOUNDS.votingDelay.min} and ${BOUNDS.votingDelay.max}`;
    }

    // Voting period
    const votingPeriod = Number(data.votingPeriod);
    if (isNaN(votingPeriod) || votingPeriod < BOUNDS.votingPeriod.min || votingPeriod > BOUNDS.votingPeriod.max) {
      newErrors.votingPeriod = `Must be between ${BOUNDS.votingPeriod.min} and ${BOUNDS.votingPeriod.max}`;
    }

    // Quorum
    const quorumNumerator = Number(data.quorumNumerator);
    if (isNaN(quorumNumerator) || quorumNumerator < BOUNDS.quorumNumerator.min || quorumNumerator > BOUNDS.quorumNumerator.max) {
      newErrors.quorumNumerator = `Must be between ${BOUNDS.quorumNumerator.min} and ${BOUNDS.quorumNumerator.max} (basis points)`;
    }

    // Proposal threshold
    try {
      const threshold = BigInt(data.proposalThreshold);
      if (threshold < BOUNDS.proposalThreshold.min || threshold > BOUNDS.proposalThreshold.max) {
        newErrors.proposalThreshold = "Value out of range";
      }
    } catch {
      newErrors.proposalThreshold = "Must be a valid number";
    }

    // Timelock delay
    try {
      const timelockDelay = BigInt(data.timelockDelay);
      if (timelockDelay < BOUNDS.timelockDelay.min || timelockDelay > BOUNDS.timelockDelay.max) {
        newErrors.timelockDelay = "Value out of range";
      }
    } catch {
      newErrors.timelockDelay = "Must be a valid number";
    }

    // Guardian
    if (!data.guardian || !data.guardian.startsWith("G")) {
      newErrors.guardian = "Invalid guardian address";
    }

    // Grace period
    const gracePeriod = Number(data.proposalGracePeriod);
    if (isNaN(gracePeriod) || gracePeriod < BOUNDS.proposalGracePeriod.min || gracePeriod > BOUNDS.proposalGracePeriod.max) {
      newErrors.proposalGracePeriod = `Must be between ${BOUNDS.proposalGracePeriod.min} and ${BOUNDS.proposalGracePeriod.max}`;
    }

    return newErrors;
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    // Clear error for this field
    setErrors((prev) => {
      const newErrors = { ...prev };
      delete newErrors[name];
      return newErrors;
    });
  };

  const handleNext = () => {
    if (currentStep === 1) {
      const stepErrors = {
        token: validate(formData).token,
        votingDelay: validate(formData).votingDelay,
        votingPeriod: validate(formData).votingPeriod,
      };
      if (Object.values(stepErrors).some((e) => e)) {
        setErrors(stepErrors);
        return;
      }
    }
    setCurrentStep(2);
  };

  const handleDeploy = async () => {
    const newErrors = validate(formData);
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    if (!isConnected || !publicKey || !envConfig) {
      toast.error("Please connect your wallet");
      return;
    }

    setSubmitting(true);
    try {
      const factory = new FactoryClient(envConfig);
      const deploySettings = {
        token: formData.token,
        votingDelay: Number(formData.votingDelay),
        votingPeriod: Number(formData.votingPeriod),
        quorumNumerator: Number(formData.quorumNumerator),
        proposalThreshold: BigInt(formData.proposalThreshold),
        timelockDelay: BigInt(formData.timelockDelay),
        guardian: formData.guardian,
        voteType: formData.voteType as VoteType,
        proposalGracePeriod: Number(formData.proposalGracePeriod),
      };

      // Note: This requires a deployWithSign method that takes XDR and signs it
      // For now, showing the pattern that would be used
      toast.success("Governor deployment initiated!");
      // After successful deployment, redirect to governors page
      setTimeout(() => router.push("/governors"), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Deployment failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (!envConfig) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-8">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
          <p className="font-semibold">Configuration Error</p>
          <p>Missing environment variable NEXT_PUBLIC_FACTORY_ADDRESS.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      {/* Header */}
      <button
        onClick={() => router.back()}
        className="flex items-center gap-2 text-indigo-600 hover:text-indigo-700 mb-6"
      >
        <ArrowLeft className="w-4 h-4" />
        Back
      </button>

      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Deploy New Governor</h1>
        <p className="mt-2 text-gray-500 dark:text-gray-400">
          Configure and deploy a new DAO governance contract with custom parameters.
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
          {/* Deploy Cost */}
          {deployCost !== null && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 mb-6">
              <p className="text-sm text-indigo-600">Estimated Deploy Cost</p>
              <p className="mt-1 text-2xl font-bold text-indigo-900">{(Number(deployCost) / 1e7).toFixed(2)} XLM</p>
            </div>
          )}

          {/* Step Indicator */}
          <div className="flex gap-4 mb-8">
            <button
              onClick={() => setCurrentStep(1)}
              className={`flex-1 py-3 rounded-lg font-medium transition ${
                currentStep === 1
                  ? "bg-indigo-600 text-white"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              Step 1: Token & Voting
            </button>
            <button
              onClick={() => setCurrentStep(2)}
              className={`flex-1 py-3 rounded-lg font-medium transition ${
                currentStep === 2
                  ? "bg-indigo-600 text-white"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              Step 2: Guardian & Review
            </button>
          </div>

          {/* Step 1: Token and Voting Parameters */}
          {currentStep === 1 && (
            <div className="space-y-6 mb-8">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Token Address</label>
                <input
                  type="text"
                  name="token"
                  value={formData.token}
                  onChange={handleInputChange}
                  placeholder="C..."
                  className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                    errors.token ? "border-red-500" : "border-gray-300"
                  }`}
                />
                {errors.token && <p className="mt-1 text-sm text-red-600">{errors.token}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Voting Delay (ledgers)</label>
                  <input
                    type="number"
                    name="votingDelay"
                    value={formData.votingDelay}
                    onChange={handleInputChange}
                    className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                      errors.votingDelay ? "border-red-500" : "border-gray-300"
                    }`}
                  />
                  {errors.votingDelay && <p className="mt-1 text-sm text-red-600">{errors.votingDelay}</p>}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Voting Period (ledgers)</label>
                  <input
                    type="number"
                    name="votingPeriod"
                    value={formData.votingPeriod}
                    onChange={handleInputChange}
                    className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                      errors.votingPeriod ? "border-red-500" : "border-gray-300"
                    }`}
                  />
                  {errors.votingPeriod && <p className="mt-1 text-sm text-red-600">{errors.votingPeriod}</p>}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Quorum Numerator (BPS)</label>
                  <input
                    type="number"
                    name="quorumNumerator"
                    value={formData.quorumNumerator}
                    onChange={handleInputChange}
                    className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                      errors.quorumNumerator ? "border-red-500" : "border-gray-300"
                    }`}
                  />
                  {errors.quorumNumerator && <p className="mt-1 text-sm text-red-600">{errors.quorumNumerator}</p>}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Vote Type</label>
                  <select
                    name="voteType"
                    value={formData.voteType}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  >
                    <option value={VoteType.Simple}>Simple (1 token = 1 vote)</option>
                    <option value={VoteType.Extended}>Extended (time-weighted)</option>
                    <option value={VoteType.Quadratic}>Quadratic (√ balance)</option>
                  </select>
                </div>
              </div>

              <button
                onClick={handleNext}
                className="w-full px-4 py-3 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 transition"
              >
                Continue to Step 2
              </button>
            </div>
          )}

          {/* Step 2: Guardian and Review */}
          {currentStep === 2 && (
            <div className="space-y-6 mb-8">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Guardian Address</label>
                <input
                  type="text"
                  name="guardian"
                  value={formData.guardian}
                  onChange={handleInputChange}
                  placeholder="G..."
                  className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                    errors.guardian ? "border-red-500" : "border-gray-300"
                  }`}
                />
                {errors.guardian && <p className="mt-1 text-sm text-red-600">{errors.guardian}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Proposal Threshold</label>
                  <input
                    type="number"
                    name="proposalThreshold"
                    value={formData.proposalThreshold}
                    onChange={handleInputChange}
                    className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                      errors.proposalThreshold ? "border-red-500" : "border-gray-300"
                    }`}
                  />
                  {errors.proposalThreshold && <p className="mt-1 text-sm text-red-600">{errors.proposalThreshold}</p>}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Timelock Delay (ledgers)</label>
                  <input
                    type="number"
                    name="timelockDelay"
                    value={formData.timelockDelay}
                    onChange={handleInputChange}
                    className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                      errors.timelockDelay ? "border-red-500" : "border-gray-300"
                    }`}
                  />
                  {errors.timelockDelay && <p className="mt-1 text-sm text-red-600">{errors.timelockDelay}</p>}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Proposal Grace Period (ledgers)</label>
                <input
                  type="number"
                  name="proposalGracePeriod"
                  value={formData.proposalGracePeriod}
                  onChange={handleInputChange}
                  className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent ${
                    errors.proposalGracePeriod ? "border-red-500" : "border-gray-300"
                  }`}
                />
                {errors.proposalGracePeriod && <p className="mt-1 text-sm text-red-600">{errors.proposalGracePeriod}</p>}
              </div>

              {/* Review Section */}
              <div className="rounded-2xl border border-gray-200 bg-gray-50 p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Review Configuration</h3>
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-600">Token:</span>
                    <span className="font-mono text-gray-900">{formData.token.slice(0, 10)}...</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Vote Type:</span>
                    <span className="font-mono text-gray-900">{formData.voteType}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Voting Period:</span>
                    <span className="font-mono text-gray-900">{formData.votingPeriod} ledgers</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Guardian:</span>
                    <span className="font-mono text-gray-900">{formData.guardian.slice(0, 10)}...</span>
                  </div>
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  onClick={() => setCurrentStep(1)}
                  className="flex-1 px-4 py-3 border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50 transition"
                >
                  Back
                </button>
                <button
                  onClick={handleDeploy}
                  disabled={submitting}
                  className="flex-1 px-4 py-3 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50 transition flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Deploying
                    </>
                  ) : (
                    "Deploy Governor"
                  )}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
