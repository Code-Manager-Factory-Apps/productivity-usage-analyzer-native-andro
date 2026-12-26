import { useCallback, useEffect, useState } from "react";

export type CaptureStatus = "stopped" | "running" | "paused";

/** Local fallback tracks event totals only. It never reads event properties or input contents. */
export function useCaptureSession() {
  const [status, setStatus] = useState<CaptureStatus>("stopped");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [keyCount, setKeyCount] = useState(0);

  const start = useCallback(() => {
    setElapsedSeconds(0);
    setKeyCount(0);
    setStatus("running");
  }, []);
  const pause = useCallback(() => setStatus((current) => current === "running" ? "paused" : current), []);
  const resume = useCallback(() => setStatus((current) => current === "paused" ? "running" : current), []);
  const stop = useCallback(() => {
    setStatus("stopped");
  }, []);

  useEffect(() => {
    if (status !== "running") return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((value) => value + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (status !== "running") return;
    const countOnlyKeydown = () => setKeyCount((value) => value + 1);
    window.addEventListener("keydown", countOnlyKeydown);
    return () => window.removeEventListener("keydown", countOnlyKeydown);
  }, [status]);

  return { status, elapsedSeconds, keyCount, start, pause, resume, stop };
}
