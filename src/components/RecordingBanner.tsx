import type { CaptureStatus } from "../hooks/useCaptureSession";
import { Icon } from "./Icons";

function formatDuration(total: number) {
  const hours = Math.floor(total / 3600).toString().padStart(2, "0");
  const minutes = Math.floor((total % 3600) / 60).toString().padStart(2, "0");
  const seconds = (total % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

export function RecordingBanner({ status, elapsedSeconds, keyCount, onPause, onResume, onStop }: {
  status: CaptureStatus;
  elapsedSeconds: number;
  keyCount: number;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}) {
  if (status === "stopped") return null;
  const paused = status === "paused";
  return <section className="recording-banner" aria-label={`Capture ${status}`}>
    <div className="recording-main">
      <div className="recording-beacon"><Icon name={paused ? "pause" : "pulse"} size={17} /></div>
      <div className="recording-copy">
        <strong>{paused ? "Session paused" : "Session running"} <span className="muted">· {formatDuration(elapsedSeconds)}</span></strong>
        <span>In-app session · count-only activity · {keyCount.toLocaleString()} typing events</span>
      </div>
    </div>
    <div className="recording-actions">
      {paused
        ? <button className="button-secondary" onClick={onResume}><Icon name="play" size={14} /> Resume</button>
        : <button className="button-secondary" onClick={onPause}><Icon name="pause" size={14} /> Pause</button>}
      <button className="button-danger" onClick={onStop}><Icon name="stop" size={13} /> Stop</button>
    </div>
  </section>;
}
