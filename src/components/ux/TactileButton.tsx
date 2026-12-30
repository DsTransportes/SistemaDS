"use client";

import React, { useState } from "react";
import { motion, type HTMLMotionProps } from "framer-motion";

export function triggerHapticTap(ms = 15): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(ms);
    } catch {
      // ignore on unsupported devices
    }
  }
}

interface TactileButtonProps extends HTMLMotionProps<"button"> {
  children: React.ReactNode;
  hapticMs?: number;
  rippleColor?: string;
}

export function TactileButton({
  children,
  className = "",
  hapticMs = 15,
  rippleColor = "rgba(0, 149, 235, 0.35)",
  onClick,
  disabled,
  ...rest
}: TactileButtonProps) {
  const [rippleKey, setRippleKey] = useState(0);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!disabled) {
      triggerHapticTap(hapticMs);
      setRippleKey((k) => k + 1);
    }
    onClick?.(e);
  };

  return (
    <motion.button
      whileTap={disabled ? undefined : { scale: 0.96 }}
      whileHover={disabled ? undefined : { scale: 1.01 }}
      transition={{ type: "spring", stiffness: 500, damping: 28 }}
      disabled={disabled}
      onClick={handleClick}
      className={`relative overflow-hidden ${className}`}
      {...rest}
    >
      {rippleKey > 0 && (
        <span
          key={rippleKey}
          aria-hidden="true"
          style={{ backgroundColor: rippleColor }}
          className="pointer-events-none absolute inset-0 rounded-inherit animate-ds-ripple"
        />
      )}
      {children}
    </motion.button>
  );
}

export function AnimatedCheckSvg({ className = "h-5 w-5 text-[#10B981]" }: { className?: string }) {
  return (
    <motion.svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <motion.circle
        cx="12"
        cy="12"
        r="9.5"
        initial={{ pathLength: 0, opacity: 0.4 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
      />
      <motion.path
        d="M8 12.5l2.7 2.7L16.5 9.5"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.32, delay: 0.15, ease: "easeOut" }}
      />
    </motion.svg>
  );
}

export function ShakeFeedback({
  shakeKey,
  children,
  className = "",
}: {
  shakeKey: string | number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      key={shakeKey}
      initial={{ x: 0 }}
      animate={{ x: [0, -10, 10, -8, 8, -4, 4, 0] }}
      transition={{ duration: 0.42, ease: "easeInOut" }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
