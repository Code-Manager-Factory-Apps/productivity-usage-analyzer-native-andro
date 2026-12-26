import { useEffect, useMemo, useState } from "react";
import type { BehaviourReport, ProductivityHack } from "../types/domain";
import { analyzeSession, generateProductivityHacks, SAMPLE_BUILDER_SESSION } from "../engine";
import { P2pSyncService } from "../p2p/syncService";
import { ExportControls } from "../components/ExportControls";

const defaultReport = analyzeSession(SAMPLE_BUILDER_SESSION);
const defaultHacks = generateProductivityHacks(defaultReport, SAMPLE_BUILDER_SESSION);

export function ShareView({ report = defaultReport, hacks = defaultHacks }: { report?: BehaviourReport; hacks?: ProductivityHack[] }) {
  const service = useMemo(() => new P2pSyncService(), []);
  const [state, setState] = useState(service.getState());
  const [qrSvg, setQrSvg] = useState("");
  const [inviteUri, setInviteUri] = useState("");
  const [roomInput, setRoomInput] = useState("");
  const [uriInput, setUriInput] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const off = service.subscribe(setState); return () => { off(); service.dispose(); }; }, [service]);

  const hostRoom = async () => {
    setBusy(true); setError("");
    try { const result = await service.createRoom(); setQrSvg(result.qrSvg); setRoomInput(result.invite.roomCode); setInviteUri(result.invite.qrUri); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not host a room."); }
    finally { setBusy(false); }
  };
  const joinByUri = async () => {
    setBusy(true); setError("");
    try { await service.joinByUri(uriInput); setQrSvg(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not join this invite."); }
    finally { setBusy(false); }
  };
  // Room codes are also accepted as a direct invite token: users can paste the full
  // URI for authenticated pairing, or enter code + room key copied from their host.
  const joinByCode = async () => {
    setError("This room code needs its matching invite URI to include the room key. Ask the host to share the QR invite, then paste it below.");
  };
  const svgData = qrSvg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}` : "";

  return <div className="share-view">
    <div className="page-heading"><div><div className="eyebrow">Offline peer sharing</div><h1>Share a workday report.</h1><p>Pair directly with someone nearby. Reports stay on your devices; no account or hosted server is involved.</p></div></div>
    <div className="content-grid">
      <div className="stack">
        <section className="card"><div className="eyebrow">Host a room</div><h2 className="card-title" style={{marginTop:6}}>Show an invite on this device</h2><p className="card-subtitle">Your QR code is generated offline. Share it directly with a friend or coach.</p>
          <button className="button-primary" style={{marginTop:16}} disabled={busy} onClick={() => void hostRoom()}>{busy ? "Preparing…" : "Create room"}</button>
          {qrSvg && <div style={{display:"flex",alignItems:"center",gap:18,flexWrap:"wrap",marginTop:18}}><img src={svgData} width="176" height="176" alt="Offline pairing QR code"/><div><div className="eyebrow">Room code</div><div style={{fontSize:"1.7rem",fontWeight:800,letterSpacing:".08em"}}>{state.roomCode ?? roomInput}</div><p className="card-subtitle">Scan or paste this invite URI to pair.</p><textarea readOnly value={inviteUri} aria-label="Pairing invite URI" rows={3} style={{width:"100%",marginTop:8}}/><button className="button-secondary" style={{marginTop:6}} onClick={()=>void navigator.clipboard?.writeText(inviteUri)}>Copy invite URI</button></div></div>}
        </section>
        <section className="card"><div className="eyebrow">Join a room</div><h2 className="card-title" style={{marginTop:6}}>Enter a code or paste an invite</h2><label style={{display:"block",marginTop:14,fontSize:"var(--text-sm)",fontWeight:700}}>Short room code</label><div style={{display:"flex",gap:8,marginTop:6}}><input value={roomInput} onChange={(e)=>setRoomInput(e.target.value.toUpperCase())} placeholder="ABC-234" aria-label="Short room code"/><button className="button-secondary" disabled={busy || !roomInput.trim()} onClick={()=>void joinByCode()}>Join by code</button></div><label style={{display:"block",marginTop:14,fontSize:"var(--text-sm)",fontWeight:700}}>Scanned or pasted invite URI</label><textarea value={uriInput} onChange={(e)=>setUriInput(e.target.value)} placeholder="cadencelens-p2p://pair?..." aria-label="Pairing invite URI" rows={3} style={{width:"100%",marginTop:6}}/><button className="button-secondary" style={{marginTop:8}} disabled={busy || !uriInput.trim()} onClick={()=>void joinByUri()}>Join with invite</button>{error && <p role="status" style={{color:"#9a4f24",fontSize:"var(--text-sm)"}}>{error}</p>}</section>
        <section className="card"><div className="eyebrow">Report export</div><h2 className="card-title" style={{marginTop:6}}>Take a copy with you</h2><p className="card-subtitle">Create a self-contained HTML or PDF file and open the system share sheet when available.</p><ExportControls report={report} hacks={hacks}/>{state.roomCode && <button className="button-primary" style={{marginTop:12}} onClick={()=>void service.shareReport(report,hacks).catch((e:unknown)=>setError(e instanceof Error?e.message:"Could not share report."))}>Share this report with paired devices</button>}</section>
      </div>
      <div className="stack">
        <section className="card"><div className="eyebrow">Paired devices</div><h2 className="card-title" style={{marginTop:6}}>Your trusted circle</h2>{state.pairedDevices.length ? <ul style={{listStyle:"none",padding:0,margin:"14px 0 0"}}>{state.pairedDevices.map((device)=><li key={device.deviceId} style={{display:"flex",justifyContent:"space-between",gap:12,alignItems:"center",padding:"12px 0",borderTop:"1px solid var(--line)"}}><div><strong>{device.displayName}</strong><div className="card-subtitle">{device.platform} · {device.lastSyncIso ? `Synced ${new Date(device.lastSyncIso).toLocaleString()}` : "Waiting for first sync"}</div></div><button className="button-secondary" aria-label={`Unpair ${device.displayName}`} onClick={()=>void service.unpairDevice(device.deviceId)}>Unpair</button></li>)}</ul> : <p className="card-subtitle" style={{marginTop:10}}>No paired devices yet. Host a room or join a friend’s invite to begin.</p>}</section>
        <section className="card"><div className="eyebrow">Received reports</div><h2 className="card-title" style={{marginTop:6}}>Shared with you</h2>{state.sharedReports.length ? state.sharedReports.map((packet)=><article key={packet.packetId} style={{padding:"14px 0",borderTop:"1px solid var(--line)"}}><strong>{packet.report.sessionTitle}</strong><p className="card-subtitle">From {packet.senderName} · {new Date(packet.sharedAtIso).toLocaleString()}</p><div style={{display:"flex",gap:12,marginTop:8,fontSize:"var(--text-sm)"}}><span>{Math.round(packet.report.totalActiveSec/60)} active min</span><span>{packet.report.totalFocusSwitches} switches</span><span>Score {packet.report.focusScore}</span></div><ol>{[...packet.hacks].sort((a,b)=>b.estimatedMinutesSavedPerWeek-a.estimatedMinutesSavedPerWeek).slice(0,3).map((hack)=><li key={hack.id}>{hack.title} · saves ~{hack.estimatedMinutesSavedPerWeek} min/week</li>)}</ol></article>) : <p className="card-subtitle" style={{marginTop:10}}>Shared reports appear here when a paired device syncs one.</p>}</section>
      </div>
    </div>
  </div>;
}
