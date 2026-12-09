import React from "react";
import { ScheduleWarning } from "@/src/types/ministry";

interface ScheduleWarningListProps {
  warnings: ScheduleWarning[];
  compact?: boolean;
}

export default function ScheduleWarningList({
  warnings,
  compact = false,
}: ScheduleWarningListProps) {
  if (!warnings.length) return null;
  return (
    <ul className={compact ? "space-y-0.5" : "space-y-1.5"}>
      {warnings.map((w, idx) => (
        <li
          key={`${w.type}-${idx}`}
          className={`flex items-start gap-1.5 ${
            compact ? "text-[11px]" : "text-sm"
          } ${
            w.type === "blackout" || w.type === "exception"
              ? "text-red-700"
              : w.type === "position"
                ? "text-purple-800"
                : "text-amber-800"
          }`}
        >
          <svg
            aria-hidden
            className={`${compact ? "w-3 h-3" : "w-4 h-4"} mt-0.5 flex-shrink-0`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
            />
          </svg>
          <span>{w.message}</span>
        </li>
      ))}
    </ul>
  );
}
