"use client";

import { useEffect, useRef, useState } from "react";
import { logClientEvent } from "@/lib/clientApi";

const INPUT_EVENTS = ["keydown", "mousemove", "mousedown", "wheel", "scroll", "touchstart", "pointerdown"] as const;

/**
 * Idle cutoff (config/study.json idleCutoffMinutes; off when cutoffMs is null). While `enabled`
 * (task page open, not paused, not away in focus mode), `idle` turns true after `cutoffMs` with no
 * keyboard, mouse, touch or scroll input, and false again on the next input. Logs idle_start
 * (with idleAfterMs) and idle_end (with idleMs: the time past the cutoff, which isn't counted as
 * active time). The cutoff period itself still counts as active time.
 */
export function useIdle(taskId: string, cutoffMs: number | null, enabled: boolean) {
  const [idle, setIdle] = useState(false);
  const lastInputRef = useRef(Date.now());
  const idleSinceRef = useRef<number | null>(null);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    if (cutoffMs === null) return;
    const endIdle = (reason: "input" | "inactive") => {
      if (idleSinceRef.current === null) return;
      logClientEvent(taskId, "idle_end", { idleMs: Date.now() - idleSinceRef.current, endedBy: reason });
      idleSinceRef.current = null;
      setIdle(false);
    };
    const onInput = () => {
      lastInputRef.current = Date.now();
      endIdle("input");
    };
    INPUT_EVENTS.forEach((t) => window.addEventListener(t, onInput, { passive: true, capture: true }));
    const id = setInterval(() => {
      if (idleSinceRef.current !== null || !enabledRef.current) return;
      if (Date.now() - lastInputRef.current >= cutoffMs) {
        idleSinceRef.current = Date.now();
        setIdle(true);
        logClientEvent(taskId, "idle_start", { idleAfterMs: cutoffMs });
      }
    }, 1000);
    return () => {
      INPUT_EVENTS.forEach((t) => window.removeEventListener(t, onInput, { capture: true }));
      clearInterval(id);
      endIdle("inactive");
    };
  }, [taskId, cutoffMs]);

  // Pausing (or a focus-mode away episode) ends an idle stretch and restarts the count on return.
  useEffect(() => {
    enabledRef.current = enabled;
    lastInputRef.current = Date.now();
    if (!enabled && idleSinceRef.current !== null) {
      logClientEvent(taskId, "idle_end", { idleMs: Date.now() - idleSinceRef.current, endedBy: "inactive" });
      idleSinceRef.current = null;
      setIdle(false);
    }
  }, [enabled, taskId]);

  return idle;
}
