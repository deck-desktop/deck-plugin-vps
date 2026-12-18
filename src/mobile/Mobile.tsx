// The Servers panel on Deck's phone app (the `Mobile` export), drawn with Deck's phone kit: the host's CPU, memory, disk
// and uptime, the homelab's power and Wi-Fi, and its containers; a screen per container to start, stop or restart it
// (stop and restart behind a confirm) and read its logs. It reads what the PC tab reads, every 5 s while open.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence } from "framer-motion";
import { FileText, Play, RotateCw, Server, Square } from "lucide-react";
import { Button, Group, Row, Sheet, Stack, toast, useNav } from "../../shim/mobile.js";
import { configured, get, getVersion, load, subscribe, vpsAction, vpsLogs, vpsStatus, type HostStatus, type VpsContainer } from "../api";
import { homelabAction, homelabLogs, homelabStatus } from "../homelab";

type Id = "vps" | "homelab";
type Act = "start" | "stop" | "restart";
const SOURCES = {
  vps: { label: "VPS", where: "the production VPS", status: vpsStatus, action: vpsAction, logs: vpsLogs },
  homelab: { label: "Homelab", where: "the homelab", status: homelabStatus, action: homelabAction, logs: homelabLogs },
};
type Source = (typeof SOURCES)[Id];
const POLL_MS = 5000;
const GREEN = "rgb(var(--tone-green-400))", RED = "rgb(var(--tone-red-400))", AMBER = "rgb(var(--tone-amber-400))";
const mono = { fontFamily: '"Cascadia Mono", ui-monospace, Consolas, monospace' };
const gib = (mb: number) => (mb / 1024).toFixed(1);
const rateOf = (b: number) => (b < 1024 ? `${Math.round(b)} B/s` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB/s` : `${(b / 1048576).toFixed(1)} MB/s`);
const errOf = (e: unknown) => String((e as Error)?.message ?? e);

/** The host's status, read every 5 s while the screen is open and the phone shows it, with the network rate from two reads. */
function useHost(src: Source) {
  const [s, setS] = useState<HostStatus | null>(null);
  const [err, setErr] = useState("");
  const [rate, setRate] = useState({ rx: 0, tx: 0 });
  const prev = useRef<{ rx: number; tx: number; t: number } | null>(null);
  const poll = useRef(async () => {});
  poll.current = async () => {
    try {
      const d = await src.status();
      setS(d); setErr("");
      const [rx, tx] = d.host.net_rx_tx, t = Date.now();
      if (prev.current && t > prev.current.t) setRate({ rx: Math.max(0, (rx - prev.current.rx) * 1000 / (t - prev.current.t)), tx: Math.max(0, (tx - prev.current.tx) * 1000 / (t - prev.current.t)) });
      prev.current = { rx, tx, t };
    } catch (e) { setErr(errOf(e)); }
  };
  useEffect(() => {
    void poll.current();
    const iv = setInterval(() => { if (!document.hidden) void poll.current(); }, POLL_MS);
    return () => clearInterval(iv);
  }, [src]);
  return { s, err, rate, refresh: () => poll.current() };
}

function Meter({ label, value, sub, pct }: { label: string; value: string; sub?: string; pct?: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[14px] bg-panel p-3.5">
      <span className="text-[13px] text-text-muted">{label}</span>
      <span className="text-[22px] font-semibold tabular-nums text-text-primary">{value}</span>
      {pct != null && <div className="h-1 overflow-hidden rounded-full bg-app"><div className="h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, background: pct > 85 ? RED : "var(--accent)" }} /></div>}
      {sub && <span className="truncate text-[12px] text-text-muted">{sub}</span>}
    </div>
  );
}

function LogsScreen({ src, name }: { src: Source; name: string }) {
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const read = () => { setText(""); src.logs(name).then(setText, (e) => setText(errOf(e))); };
  useEffect(read, []);
  useEffect(() => { end.current?.scrollIntoView(); }, [text]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <pre className="m-0 whitespace-pre-wrap break-words p-4 text-[11.5px] leading-relaxed text-text-secondary" style={mono}>{text || "Loading…"}</pre>
        <div ref={end} />
      </div>
      <div className="shrink-0 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-2"><Button icon={<RotateCw size={17} />} onClick={read} className="w-full">Refresh</Button></div>
    </div>
  );
}

function ContainerScreen({ src, first, refresh }: { src: Source; first: VpsContainer; refresh: () => Promise<void> }) {
  const nav = useNav();
  const [c, setC] = useState(first);
  const [ask, setAsk] = useState<Act | null>(null);
  const [busy, setBusy] = useState(false);
  const running = c.state === "running";
  const act = async (a: Act) => {
    setAsk(null); setBusy(true);
    try {
      await src.action(c.name, a);
      const d = await src.status();
      setC(d.containers.find((x) => x.name === c.name) ?? c);
      toast(`${c.name} ${a === "start" ? "started" : a === "stop" ? "stopped" : "restarted"}`);
    } catch (e) { toast(`Could not ${a} ${c.name}: ${errOf(e)}`, "error"); }
    finally { setBusy(false); void refresh(); }
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-8">
      <Group>
        <Row label="State" value={<span style={{ color: running ? GREEN : undefined }}>{c.state}</span>} />
        <Row label="Status" value={c.status} />
        {running && <Row label="CPU" value={<span style={mono}>{c.cpu}</span>} />}
        {running && <Row label="Memory" value={<span className="text-[13px]" style={mono}>{c.mem}</span>} />}
      </Group>
      <Group><Row icon={<FileText size={19} />} label="Logs" note="The last 200 lines" onClick={() => nav.push(<LogsScreen src={src} name={c.name} />, `${c.name} logs`)} /></Group>
      <div className="mx-4 mt-6 flex flex-col gap-2">
        {running ? <>
          <Button icon={<RotateCw size={17} />} disabled={busy} onClick={() => setAsk("restart")} className="w-full">Restart</Button>
          <Button kind="danger" icon={<Square size={16} />} disabled={busy} onClick={() => setAsk("stop")} className="w-full">Stop</Button>
        </> : <Button kind="primary" icon={<Play size={17} />} disabled={busy} onClick={() => void act("start")} className="w-full">Start</Button>}
      </div>
      <AnimatePresence>
        {ask && (
          <Sheet title={`${ask === "stop" ? "Stop" : "Restart"} ${c.name}?`} onClose={() => setAsk(null)}>
            <p className="px-4 pb-3 text-[14px] leading-[1.5] text-text-secondary">It runs on {src.where}.{c.name === "caddy" ? " This is the reverse proxy: every site goes down." : ""}</p>
            <div className="flex flex-col gap-2 px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
              <Button kind="danger" onClick={() => void act(ask)} className="w-full">{ask === "stop" ? "Stop" : "Restart"}</Button>
              <Button onClick={() => setAsk(null)} className="w-full">Cancel</Button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}

function Host({ id }: { id: Id }) {
  const nav = useNav();
  const src = SOURCES[id];
  const { s, err, rate, refresh } = useHost(src);
  const h = s?.host;
  const mem = h ? (h.mem_total_used[1] / h.mem_total_used[0]) * 100 : 0;
  const disk = h ? (h.disk_total_used_mb[1] / h.disk_total_used_mb[0]) * 100 : 0;
  const cpu = h ? (h.cpu_pct ?? Math.min(100, (h.load[0] / h.nproc) * 100)) : 0;
  const x = s?.extra;
  return (
    <>
      {err && <p className="mx-5 mt-3 text-[14px]" style={{ color: AMBER }}>Reconnecting: {err}</p>}
      {!s && !err && <p className="mx-5 mt-4 text-[14px] text-text-muted">Connecting to {src.label}…</p>}
      {h && (
        <div className="mx-4 mt-3 grid grid-cols-2 gap-2.5">
          <Meter label="CPU" value={`${cpu.toFixed(0)}%`} pct={cpu} sub={`${h.nproc} cores · load ${h.load[0]}`} />
          <Meter label="Memory" value={`${mem.toFixed(0)}%`} pct={mem} sub={`${gib(h.mem_total_used[1])} / ${gib(h.mem_total_used[0])} GiB`} />
          <Meter label="Disk" value={`${disk.toFixed(0)}%`} pct={disk} sub={`${gib(h.disk_total_used_mb[1])} / ${gib(h.disk_total_used_mb[0])} GiB`} />
          <Meter label="Up" value={h.uptime.replace(/^up /, "").split(",")[0] || "—"} sub={`↓ ${rateOf(rate.rx)} ↑ ${rateOf(rate.tx)}`} />
        </div>
      )}
      {x && (
        <Group>
          <Row label="Power" value={x.ac == null ? "—" : x.ac ? "Mains" : "On battery"} note={x.battery ? `Battery ${x.battery.pct}% · ${x.battery.state.toLowerCase()}` : undefined} />
          <Row label="Wi-Fi" value={x.wifi ? `${x.wifi.dbm} dBm` : "Not on Wi-Fi"} note={x.wifi?.iface} />
        </Group>
      )}
      {s && (
        <Group title={`Containers · ${s.containers.length}`}>
          {!s.containers.length && <p className="px-4 py-3 text-[14px] text-text-muted">No containers.</p>}
          {s.containers.map((c) => (
            <Row key={c.name} icon={<span className="size-2.5 rounded-full" style={{ background: c.state === "running" ? GREEN : "var(--text-muted)" }} />}
              label={<span style={mono}>{c.name}</span>} note={c.status} value={c.state === "running" ? <span className="text-[13px]" style={mono}>{c.cpu}</span> : undefined}
              onClick={() => nav.push(<ContainerScreen src={src} first={c} refresh={refresh} />, c.name)} />
          ))}
        </Group>
      )}
    </>
  );
}

function Home() {
  useSyncExternalStore(subscribe, getVersion);
  useEffect(() => { void load(); }, []);
  const lab = Boolean(get().homelab), vps = configured();
  const [pick, setId] = useState<Id>("vps");
  const id: Id = vps && lab ? pick : vps ? "vps" : "homelab";
  if (!vps && !lab) return (
    <div className="mx-5 mt-6 flex items-start gap-3 text-[14px] leading-snug text-text-muted"><Server size={19} className="mt-0.5 shrink-0" />
      No server is set up. On the PC, Settings › Plugins › Servers takes the VPS backend's URL and token, or a homelab's SSH host.</div>
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-8">
      {vps && lab && (
        <div className="mx-4 mt-3 flex gap-1 rounded-full bg-panel p-1">
          {(["vps", "homelab"] as const).map((v) => (
            <button key={v} onClick={() => setId(v)} className={"h-9 flex-1 rounded-full text-[14px] " + (id === v ? "bg-card text-text-primary" : "text-text-muted")}>{SOURCES[v].label}</button>
          ))}
        </div>
      )}
      <Host key={id} id={id} />
    </div>
  );
}

export function Mobile() {
  return <div className="flex h-full min-h-0 flex-col bg-app text-text-primary"><Stack root={<Home />} /></div>;
}
