import { useState } from "react";
import { Icon, type IconName } from "./components/Icons";
import { RecordingBanner } from "./components/RecordingBanner";
import { useCaptureSession } from "./hooks/useCaptureSession";

type Page = "Overview" | "Capture" | "Patterns" | "Week" | "Privacy";
const navigation: { name: Page; icon: IconName }[] = [
  { name: "Overview", icon: "grid" }, { name: "Capture", icon: "pulse" },
  { name: "Patterns", icon: "chart" }, { name: "Week", icon: "calendar" }, { name: "Privacy", icon: "shield" },
];

function NavButton({ name, icon, active, onClick }: { name: Page; icon: IconName; active: boolean; onClick: () => void }) {
  return <button className={`nav-button${active ? " active" : ""}`} aria-current={active ? "page" : undefined} onClick={onClick}><Icon className="nav-icon" name={icon} size={18}/><span>{name}</span></button>;
}

function Overview({ start, running }: { start: () => void; running: boolean }) {
  return <>
    <div className="page-heading">
      <div><div className="eyebrow">Your workday, in focus</div><h1>A clearer rhythm.</h1><p>Small patterns add up. Here’s a calm snapshot of how your time is moving today.</p></div>
      {!running && <button className="button-primary heading-action" onClick={start}><Icon name="play" size={15}/> Start a session</button>}
    </div>
    <div className="content-grid">
      <div className="stack">
        <div className="metric-grid">
          <div className="metric-card"><div className="metric-label">Focused time</div><div className="metric-value">3h 42m</div><div className="metric-detail">Across 5 work blocks</div></div>
          <div className="metric-card"><div className="metric-label">Context switches</div><div className="metric-value">28</div><div className="metric-detail">6 fewer than usual</div></div>
          <div className="metric-card"><div className="metric-label">Longest focus</div><div className="metric-value">58m</div><div className="metric-detail">Late morning</div></div>
        </div>
        <section className="card"><div className="eyebrow">Today at a glance</div><h2 className="card-title" style={{marginTop:5}}>Where your time went</h2><p className="card-subtitle">A balanced mix, with room for deeper work.</p>
          <div className="activity-row"><span>Deep work</span><div className="activity-track"><div className="activity-fill" style={{width:"68%"}}/></div><span>2h 31m</span></div>
          <div className="activity-row"><span>Messages</span><div className="activity-track"><div className="activity-fill" style={{width:"31%",background:"#9bc7a8"}}/></div><span>1h 09m</span></div>
          <div className="activity-row"><span>Planning</span><div className="activity-track"><div className="activity-fill" style={{width:"17%",background:"#d4df8c"}}/></div><span>38m</span></div>
          <div className="activity-row"><span>Other</span><div className="activity-track"><div className="activity-fill" style={{width:"11%",background:"#c7d7d0"}}/></div><span>24m</span></div>
        </section>
        <section className="card"><div className="eyebrow">A useful nudge</div><div className="insight"><div className="insight-mark"><Icon name="spark" size={16}/></div><div><strong>Give your best hour a little more room</strong><p>Your longest focus block started around 10:00. Try protecting that window from quick message checks tomorrow.</p></div></div></section>
      </div>
      <div className="stack">
        <section className="card"><div className="eyebrow">Focus score</div><div className="focus-visual"><div className="focus-ring"><div className="focus-ring-inner"><div className="focus-score">78</div><div className="focus-caption">steady pace</div></div></div></div><p className="card-subtitle" style={{textAlign:"center"}}>Your work had a strong, consistent flow today.</p></section>
        <section className="card"><div className="eyebrow">One pattern to try</div><div className="insight"><div className="insight-mark"><Icon name="keyboard" size={16}/></div><div><strong>Keep the project window close</strong><p>Switches between notes and your editor cluster in the afternoon. A side-by-side layout could save a few resets.</p></div></div><div style={{display:"flex",alignItems:"center",gap:6,color:"var(--accent-strong)",fontSize:"var(--text-xs)",fontWeight:700}}>See your patterns <Icon name="arrow" size={14}/></div></section>
        <section className="card"><div className="eyebrow">Privacy, always</div><div className="insight"><div className="insight-mark"><Icon name="shield" size={16}/></div><div><strong>Your words stay yours</strong><p>CadenceLens counts activity. It never records typed text or takes screenshots.</p></div></div></section>
      </div>
    </div>
  </>;
}

function SecondaryPage({ page, start, running }: { page: Exclude<Page,"Overview">; start: () => void; running: boolean }) {
  const details: Record<Exclude<Page,"Overview">, { eyebrow: string; title: string; description: string; icon: IconName }> = {
    Capture: { eyebrow:"Gentle tracking", title:"Make space for your work.", description:"Start an in-app focus session. On this device, system-wide activity isn’t available, so CadenceLens tracks only this app and tells you plainly what it can see.", icon:"pulse" },
    Patterns: { eyebrow:"Your work habits", title:"Patterns worth noticing.", description:"See which activities flow together, where interruptions gather, and which focus windows are working for you.", icon:"chart" },
    Week: { eyebrow:"A wider view", title:"Progress, week by week.", description:"Compare your focus blocks and switching rhythm over time. Your history stays on this device.", icon:"calendar" },
    Privacy: { eyebrow:"Private by design", title:"Your activity stays yours.", description:"CadenceLens keeps analysis on your device. It counts events and time; it never stores what you type or captures your screen.", icon:"shield" },
  };
  const detail = details[page];
  return <><div className="page-heading"><div><div className="eyebrow">{detail.eyebrow}</div><h1>{detail.title}</h1><p>{detail.description}</p></div>{page === "Capture" && !running && <button className="button-primary heading-action" onClick={start}><Icon name="play" size={15}/> Start session</button>}</div>
    <div className="content-grid"><section className="card"><div className="eyebrow">{page === "Privacy" ? "What is counted" : "Capture status"}</div><div className="insight"><div className="insight-mark"><Icon name={detail.icon} size={16}/></div><div><strong>{page === "Privacy" ? "Numeric event totals only" : "In-app mode is available"}</strong><p>{page === "Privacy" ? "Typing and pointer activity can be represented as totals. No key characters, text values, coordinates, or screenshots are inspected or saved." : "This app can count its own session activity. System-wide tracking depends on operating system permissions and capabilities."}</p></div></div><div className="pill" style={{color:"var(--amber)",background:"var(--amber-soft)"}}><span className="pill-dot"/> In-app tracking only</div></section>
      <section className="card"><div className="eyebrow">Session controls</div><h2 className="card-title" style={{marginTop:7}}>Ready when you are</h2><p className="card-subtitle">Start to see a persistent status bar with pause and stop controls wherever you go.</p>{page !== "Privacy" && !running && <button className="button-secondary" style={{marginTop:18}} onClick={start}><Icon name="play" size={14}/> Begin focus session</button>}</section>
      <section className="card"><div className="eyebrow">Your data</div><div className="insight"><div className="insight-mark"><Icon name="leaf" size={16}/></div><div><strong>On-device, by default</strong><p>No account or cloud upload is needed to use CadenceLens.</p></div></div></section>
    </div>
  </>;
}

export function App() {
  const [page, setPage] = useState<Page>("Overview");
  const capture = useCaptureSession();
  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark"><Icon name="pulse" size={20}/></div><div><div className="brand-name">CadenceLens</div><div className="brand-caption">a better feel for your day</div></div></div>
      <div className="eyebrow nav-label">Workspace</div><nav className="nav-list" aria-label="Main navigation">{navigation.map((item)=><NavButton key={item.name} {...item} active={page===item.name} onClick={()=>setPage(item.name)}/>)}</nav>
      <div className="sidebar-spacer"/><div className="sidebar-note"><strong>Private by nature</strong><p>Your work patterns stay on this device. Typed words are never collected.</p></div><div className="sidebar-foot">CadenceLens · Personal workspace</div>
    </aside>
    <main className="workspace"><div className="workspace-inner"><header className="topline"><div className="topline-copy">A little more focus, one day at a time</div><div className="profile-chip"><div className="avatar">CL</div><span>Personal space</span></div></header>
      <RecordingBanner status={capture.status} elapsedSeconds={capture.elapsedSeconds} keyCount={capture.keyCount} onPause={capture.pause} onResume={capture.resume} onStop={capture.stop}/>
      {page === "Overview" ? <Overview start={capture.start} running={capture.status !== "stopped"}/> : <SecondaryPage page={page} start={capture.start} running={capture.status !== "stopped"}/>}
    </div></main>
    <nav className="mobile-nav" aria-label="Main navigation">{navigation.map((item)=><NavButton key={item.name} {...item} active={page===item.name} onClick={()=>setPage(item.name)}/>)}</nav>
  </div>;
}
