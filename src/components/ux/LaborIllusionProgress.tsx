"use client";

import React from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Loader2 } from "lucide-react";

export interface LaborStep {
  label: string;
}

export function LaborIllusionProgress({
  title,
  steps,
  currentStepIndex,
}: {
  title?: string;
  steps: string[];
  currentStepIndex: number;
}) {
  const total = Math.max(1, steps.length);
  const pct = Math.min(100, Math.round(((currentStepIndex + 1) / total) * 100));

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-[#0095EB]/30 bg-[#E6F4FD] p-4 shadow-xs space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#0B1C26]">
        <span>{title || "Processando operação..."}</span>
        <span className="font-mono text-[#007AC2]">{pct}%</span>
      </div>

      <div className="h-2 w-full overflow-hidden rounded-full bg-white/80">
        <motion.div
          className="h-full rounded-full bg-linear-to-r from-[#0095EB] to-[#00B4D8]"
          initial={{ width: "0%" }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        />
      </div>

      <div className="space-y-1.5 pt-0.5">
        {steps.map((step, idx) => {
          const done = idx < currentStepIndex || (idx === currentStepIndex && currentStepIndex >= steps.length - 1);
          const active = idx === currentStepIndex && !done;
          return (
            <div
              key={step}
              className={`flex items-center gap-2 text-xs transition-opacity ${
                idx <= currentStepIndex ? "opacity-100" : "opacity-40"
              }`}
            >
              {done ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981] shrink-0" />
              ) : active ? (
                <Loader2 className="h-3.5 w-3.5 text-[#0095EB] animate-spin shrink-0" />
              ) : (
                <span className="h-3.5 w-3.5 rounded-full border border-slate-300 shrink-0" />
              )}
              <span
                className={
                  done
                    ? "font-semibold text-[#0B1C26]"
                    : active
                    ? "font-medium text-[#007AC2]"
                    : "text-[#64748B]"
                }
              >
                {step}
              </span>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs animate-pulse space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="h-4 w-32 rounded bg-slate-200" />
        <div className="h-5 w-20 rounded-full bg-[#E6F4FD]" />
      </div>
      {Array.from({ length: lines }).map((_, idx) => (
        <div
          key={idx}
          className={`h-3 rounded bg-slate-100 ${
            idx === lines - 1 ? "w-2/3" : "w-full"
          }`}
        />
      ))}
    </div>
  );
}

/**
 * Executa uma sequência visual de Labor Illusion sem travar a UI.
 */
export async function runLaborIllusionSequence(
  stepsCount: number,
  setIndex: (idx: number) => void,
  stepDelayMs = 170
): Promise<void> {
  for (let i = 0; i < stepsCount; i++) {
    setIndex(i);
    await new Promise((r) => setTimeout(r, stepDelayMs));
  }
}
