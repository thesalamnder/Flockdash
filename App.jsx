import { useState, useEffect, useRef, useCallback } from "react";

// ─── Tokens ────────────────────────────────────────────────────────────────
const C = {
  bg: "#0a0c0f", surface: "#111318", border: "#1e2530",
  green: "#00ff88", amber: "#ffaa00", red: "#ff3b3b",
  blue: "#4fc3f7", muted: "#4a5568", dimGreen: "#00ff8833",
  dimRed: "#ff3b3b22", dimBlue: "#4fc3f722",
  text: "#c8d0dc", dimText: "#6b7a8d",
};

const METHOD_LABELS = {
  wifi_wildcard_probe: { label: "WILDCARD PROBE", color: C.red },
  wifi_oui_addr2:      { label: "OUI TX",         color: C.amber },
  wifi_oui_addr1:      { label: "OUI RX",         color: C.amber },
  wifi_oui_addr3:      { label: "OUI BSSID",      color: C.amber },
  ble_oui:             { label: "BLE OUI",         color: C.green },
  ble_manufacturer:    { label: "BLE MFR ID",      color: C.green },
  ble_name:            { label: "BLE NAME",        color: C.green },
  wifi_ssid:           { label: "SSID MATCH",      color: C.amber },
};

// ─── GPS state machine ─────────────────────────────────────────────────────
// idle → requesting → locked | error | denied
const GPS_STATE = { IDLE: "idle", REQ: "requesting", LOCKED: "locked", ERROR: "error", DENIED: "denied" };

// ─── Helpers ───────────────────────────────────────────────────────────────
const ts = () => new Date().toLocaleTimeString("en-US", { hour12: false });

function rssiBar(rssi) {
  const bars = Math.round(Math.max(0, Math.min(100, ((rssi + 100) / 70) * 100)) / 20);
  return Array.from({ length: 5 }, (_, i) => i < bars ? "█" : "░").join("");
}

function parseJsonLine(line) {
  try {
    const o = JSON.parse(line.trim());
    if (o.event === "detection" && o.mac_address) return o;
  } catch {}
  return null;
}

function fmtAccuracy(m) {
  if (m == null) return "?";
  if (m < 5)   return `±${m.toFixed(1)}m ●●●●`;
  if (m < 15)  return `±${m.toFixed(0)}m ●●●○`;
  if (m < 50)  return `±${m.toFixed(0)}m ●●○○`;
  if (m < 150) return `±${m.toFixed(0)}m ●○○○`;
  return `±${m.toFixed(0)}m ○○○○`;
}

function fmtHeading(deg) {
  if (deg == null) return "---";
  const dirs = ["N","NE","E","SE","S","SW","W","NW"];
  return dirs[Math.round(deg / 45) % 8] + ` ${deg.toFixed(0)}°`;
}

function fmtSpeed(mps) {
  if (mps == null || mps < 0.3) return "0.0 mph";
  return `${(mps * 2.23694).toFixed(1)} mph`;
}

function haversineM(a, b) {
  const R = 6371000, dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1-s));
}

// ─── Demo data ─────────────────────────────────────────────────────────────
const DEMO_MACS = [
  { mac: "70:c9:4e:11:22:33", method: "wifi_wildcard_probe", rssi: -58, ch: 6  },
  { mac: "3c:91:80:aa:bb:cc", method: "wifi_oui_addr2",      rssi: -72, ch: 1  },
  { mac: "d8:f3:bc:dd:ee:ff", method: "wifi_oui_addr1",      rssi: -81, ch: 11 },
  { mac: "82:6b:f2:00:11:22", method: "wifi_wildcard_probe", rssi: -65, ch: 6  },
  { mac: "14:5a:fc:33:44:55", method: "ble_oui",             rssi: -69, ch: 0  },
];
let demoIdx = 0;
// Demo GPS: random walk around a fixed origin
let demoLat = 42.3601, demoLng = -83.0000;
function nextDemoLine() {
  const d = DEMO_MACS[demoIdx % DEMO_MACS.length]; demoIdx++;
  demoLat += (Math.random() - 0.5) * 0.0004;
  demoLng += (Math.random() - 0.5) * 0.0005;
  return JSON.stringify({
    event: "detection", detection_method: d.method,
    protocol: d.method.startsWith("ble") ? "ble" : "wifi_2_4ghz",
    mac_address: d.mac, oui: d.mac.slice(0, 8), device_name: "",
    rssi: d.rssi, channel: d.ch, frequency: d.ch ? 2407 + d.ch * 5 : 0, ssid: "",
    _demo_gps: { lat: demoLat, lng: demoLng, accuracy: 8, altitude: 185, heading: Math.random()*360, speed: 4.2 },
  });
}

// ─── Global CSS ────────────────────────────────────────────────────────────
const GLOBAL_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Share+Tech+Mono&family=Inter:wght@400;600&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body, #root { height: 100%; background: ${C.bg}; }
  ::-webkit-scrollbar { width: 4px; }
  ::-webkit-scrollbar-thumb { background: ${C.border}; border-radius: 2px; }
  @keyframes pulse  { 0%,100%{opacity:1} 50%{opacity:.25} }
  @keyframes slideIn{ from{opacity:0;transform:translateY(-5px)} to{opacity:1;transform:none} }
  @keyframes spin   { to{transform:rotate(360deg)} }
  @keyframes scanline { 0%{top:-8px} 100%{top:100%} }
  @keyframes gpsPulse { 0%,100%{box-shadow:0 0 0 0 ${C.green}55} 50%{box-shadow:0 0 0 8px ${C.green}00} }
  .live-dot  { animation: pulse 1.4s ease-in-out infinite; }
  .det-row   { animation: slideIn 0.18s ease-out; }
  .spin      { animation: spin 1s linear infinite; }
  .gps-ring  { animation: gpsPulse 2s ease-out infinite; }
  .scanline  { position:absolute; left:0; right:0; height:8px;
               background:linear-gradient(transparent,${C.green}18,transparent);
               animation:scanline 3s linear infinite; pointer-events:none; }
`;

// ─── StatusBar ─────────────────────────────────────────────────────────────
function StatusBar({ connected, demoMode, port, gpsState, gps, total, onClear }) {
  const gpsColor = { locked: C.green, requesting: C.amber, error: C.red, denied: C.red, idle: C.muted }[gpsState];
  const gpsLabel = {
    locked: gps ? `${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}` : "LOCKED",
    requesting: "ACQUIRING…", error: "GPS ERROR", denied: "DENIED", idle: "NO GPS",
  }[gpsState];
  return (
    <div style={{
      display:"flex", alignItems:"center", gap:8, padding:"6px 12px",
      background:C.surface, borderBottom:`1px solid ${C.border}`,
      fontFamily:"'Share Tech Mono',monospace", fontSize:10, color:C.dimText, flexWrap:"wrap",
    }}>
      <span style={{display:"flex",alignItems:"center",gap:4}}>
        <span className={connected||demoMode?"live-dot":""} style={{
          width:7,height:7,borderRadius:"50%",display:"inline-block",
          background: demoMode?C.amber:connected?C.green:C.muted,
        }}/>
        <span style={{color:demoMode?C.amber:connected?C.green:C.muted}}>
          {demoMode?"DEMO":connected?(port||"CONNECTED"):"OFFLINE"}
        </span>
      </span>
      <span style={{color:C.border}}>│</span>
      <span style={{display:"flex",alignItems:"center",gap:3}}>
        <span style={{color:gpsColor}} className={gpsState==="requesting"?"spin":gpsState==="locked"?"gps-ring":""}>
          {gpsState==="requesting"?"◌":"⌖"}
        </span>
        <span style={{color:gpsColor}}>{gpsLabel}</span>
        {gps?.accuracy != null && gpsState==="locked" && (
          <span style={{color:C.dimText, fontSize:9}}>±{gps.accuracy.toFixed(0)}m</span>
        )}
      </span>
      <span style={{color:C.border}}>│</span>
      <span><span style={{color:C.green}}>{total}</span> DET</span>
      <button onClick={onClear} style={{
        marginLeft:"auto",background:"none",border:`1px solid ${C.border}`,
        color:C.dimText,fontFamily:"'Share Tech Mono',monospace",
        fontSize:9,padding:"2px 7px",borderRadius:2,cursor:"pointer",
      }}>CLR</button>
    </div>
  );
}

// ─── DetectionRow ──────────────────────────────────────────────────────────
function DetectionRow({ det }) {
  const m = METHOD_LABELS[det.detection_method] || { label: det.detection_method, color: C.text };
  const isHP = det.detection_method === "wifi_wildcard_probe";
  return (
    <div className="det-row" style={{
      display:"grid", gridTemplateColumns:"52px 1fr auto", gap:6,
      padding:"7px 10px", borderBottom:`1px solid ${C.border}`,
      background: isHP ? C.dimRed : "transparent",
      fontFamily:"'Share Tech Mono',monospace", fontSize:12, alignItems:"center",
    }}>
      <span style={{color:C.dimText,fontSize:9}}>{det._ts}</span>
      <div>
        <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:2}}>
          <span style={{color:m.color,fontSize:9,border:`1px solid ${m.color}44`,
            borderRadius:2,padding:"0 4px",letterSpacing:1}}>{m.label}</span>
          {isHP && <span style={{color:C.red,fontSize:9}}>▲ HIGH CONF</span>}
          {det._gps && <span style={{color:C.blue,fontSize:9}}>⌖ GPS</span>}
        </div>
        <div style={{color:C.text,letterSpacing:"0.04em"}}>{det.mac_address}</div>
        {det.device_name && <div style={{color:C.dimText,fontSize:9}}>{det.device_name}</div>}
        {det._gps && (
          <div style={{color:C.blue,fontSize:9,marginTop:1}}>
            {det._gps.lat.toFixed(5)}, {det._gps.lng.toFixed(5)}
            {det._gps.accuracy != null && ` ±${det._gps.accuracy.toFixed(0)}m`}
          </div>
        )}
      </div>
      <div style={{textAlign:"right"}}>
        <div style={{color:C.dimText,fontSize:9}}>{rssiBar(det.rssi)}</div>
        <div style={{color:C.dimText,fontSize:9}}>{det.rssi} dBm{det.channel?` ch${det.channel}`:""}</div>
      </div>
    </div>
  );
}

// ─── MacTable ──────────────────────────────────────────────────────────────
function MacTable({ detections }) {
  const map = {};
  detections.forEach(d => {
    if (!map[d.mac_address]) map[d.mac_address] = { ...d, count: 0, gpsCount: 0 };
    map[d.mac_address].count++;
    if (d._gps) map[d.mac_address].gpsCount++;
  });
  const rows = Object.values(map).sort((a,b) => b.count - a.count);
  return (
    <div style={{fontFamily:"'Share Tech Mono',monospace",fontSize:11}}>
      <div style={{display:"grid",gridTemplateColumns:"1fr 80px 50px 36px 36px",
        padding:"5px 10px",color:C.dimText,fontSize:9,
        borderBottom:`1px solid ${C.border}`,letterSpacing:1}}>
        <span>MAC</span><span>METHOD</span><span>RSSI</span><span>HITS</span><span>GPS</span>
      </div>
      {rows.length===0 && (
        <div style={{padding:"24px 10px",color:C.muted,textAlign:"center",fontSize:11}}>
          NO DETECTIONS YET
        </div>
      )}
      {rows.map(r => {
        const m = METHOD_LABELS[r.detection_method]||{label:"UNK",color:C.muted};
        return (
          <div key={r.mac_address} style={{
            display:"grid",gridTemplateColumns:"1fr 80px 50px 36px 36px",
            padding:"6px 10px",borderBottom:`1px solid ${C.border}`,
            color:C.text,alignItems:"center",
          }}>
            <span style={{fontSize:10}}>{r.mac_address}</span>
            <span style={{color:m.color,fontSize:9}}>{m.label}</span>
            <span style={{color:C.dimText,fontSize:10}}>{r.rssi}</span>
            <span style={{color:r.count>1?C.amber:C.dimText}}>×{r.count}</span>
            <span style={{color:r.gpsCount>0?C.blue:C.muted,fontSize:9}}>
              {r.gpsCount>0?`⌖${r.gpsCount}`:"—"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ─── GPS Panel ─────────────────────────────────────────────────────────────
function GpsPanel({ gpsState, gps, gpsHistory, onRequest, onStop, detections }) {
  const gpsPoints = detections.filter(d => d._gps);
  const hasGps = gpsState === GPS_STATE.LOCKED && gps;

  // SVG scatter map
  const renderMap = () => {
    if (gpsPoints.length === 0) return null;
    const lats = gpsPoints.map(d=>d._gps.lat);
    const lngs = gpsPoints.map(d=>d._gps.lng);
    const minLat=Math.min(...lats), maxLat=Math.max(...lats);
    const minLng=Math.min(...lngs), maxLng=Math.max(...lngs);
    const pad = 0.0008;
    const W=320, H=180;
    const toX = lng => ((lng-minLng+pad)/(maxLng-minLng+pad*2))*W;
    const toY = lat => H-((lat-minLat+pad)/(maxLat-minLat+pad*2))*H;
    // current pos
    const cx = hasGps ? toX(gps.lng) : null;
    const cy = hasGps ? toY(gps.lat) : null;
    return (
      <div style={{padding:"10px 10px 0"}}>
        <div style={{fontSize:9,color:C.dimText,fontFamily:"'Share Tech Mono',monospace",
          marginBottom:4}}>DETECTION MAP // {gpsPoints.length} GPS-TAGGED</div>
        <svg width="100%" viewBox={`0 0 ${W} ${H}`}
          style={{background:C.bg,borderRadius:4,border:`1px solid ${C.border}`}}>
          {/* grid lines */}
          {[0.25,0.5,0.75].map(f=>(
            <g key={f}>
              <line x1={W*f} y1={0} x2={W*f} y2={H} stroke={C.border} strokeWidth={0.5}/>
              <line x1={0} y1={H*f} x2={W} y2={H*f} stroke={C.border} strokeWidth={0.5}/>
            </g>
          ))}
          {/* detection points */}
          {gpsPoints.map((d,i)=>{
            const isHP = d.detection_method==="wifi_wildcard_probe";
            const x=toX(d._gps.lng), y=toY(d._gps.lat);
            return (
              <g key={i}>
                {isHP && <circle cx={x} cy={y} r={10} fill="none" stroke={C.red} strokeWidth={0.8} opacity={0.4}/>}
                <circle cx={x} cy={y} r={isHP?5:3.5}
                  fill={isHP?C.red:C.amber} opacity={0.85}/>
              </g>
            );
          })}
          {/* current GPS position */}
          {cx!=null && (
            <g>
              <circle cx={cx} cy={cy} r={14} fill="none" stroke={C.blue} strokeWidth={0.8} opacity={0.3}/>
              <circle cx={cx} cy={cy} r={7}  fill="none" stroke={C.blue} strokeWidth={1.2} opacity={0.7}/>
              <circle cx={cx} cy={cy} r={2.5} fill={C.blue}/>
              <line x1={cx} y1={cy-14} x2={cx} y2={cy-7} stroke={C.blue} strokeWidth={0.8} opacity={0.5}/>
              <line x1={cx} y1={cy+7}  x2={cx} y2={cy+14} stroke={C.blue} strokeWidth={0.8} opacity={0.5}/>
              <line x1={cx-14} y1={cy} x2={cx-7} y2={cy} stroke={C.blue} strokeWidth={0.8} opacity={0.5}/>
              <line x1={cx+7}  y1={cy} x2={cx+14} y2={cy} stroke={C.blue} strokeWidth={0.8} opacity={0.5}/>
            </g>
          )}
        </svg>
        <div style={{display:"flex",gap:14,marginTop:6,
          fontFamily:"'Share Tech Mono',monospace",fontSize:9,color:C.dimText}}>
          <span><span style={{color:C.red}}>●</span> Wildcard Probe</span>
          <span><span style={{color:C.amber}}>●</span> OUI Match</span>
          <span><span style={{color:C.blue}}>◎</span> You</span>
        </div>
      </div>
    );
  };

  // GPS fix info card
  const infoCard = (label, value, color=C.text) => (
    <div style={{background:C.bg,border:`1px solid ${C.border}`,borderRadius:3,
      padding:"6px 10px",flex:1,minWidth:100}}>
      <div style={{fontSize:9,color:C.dimText,fontFamily:"'Share Tech Mono',monospace",
        letterSpacing:1,marginBottom:2}}>{label}</div>
      <div style={{fontSize:13,color,fontFamily:"'Share Tech Mono',monospace"}}>{value}</div>
    </div>
  );

  return (
    <div style={{padding:"0 0 12px"}}>
      {/* GPS status header */}
      <div style={{padding:"10px 12px 8px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
          <div style={{
            width:36,height:36,borderRadius:"50%",
            background: hasGps?C.dimGreen : gpsState===GPS_STATE.REQ?`${C.amber}22`:`${C.muted}22`,
            border:`2px solid ${hasGps?C.green:gpsState===GPS_STATE.REQ?C.amber:C.muted}`,
            display:"flex",alignItems:"center",justifyContent:"center",
            fontSize:16,
            ...(hasGps?{boxShadow:`0 0 12px ${C.green}44`}:{}),
          }}>
            {gpsState===GPS_STATE.REQ ? (
              <span className="spin" style={{display:"inline-block",color:C.amber}}>◌</span>
            ) : (
              <span style={{color:hasGps?C.green:C.muted}}>⌖</span>
            )}
          </div>
          <div>
            <div style={{fontFamily:"'Share Tech Mono',monospace",fontSize:12,
              color: hasGps?C.green:gpsState===GPS_STATE.REQ?C.amber:
                     gpsState===GPS_STATE.DENIED?C.red:C.muted}}>
              {{
                idle:"GPS INACTIVE",requesting:"ACQUIRING LOCK…",
                locked:"GPS LOCKED",error:"GPS ERROR",denied:"PERMISSION DENIED",
              }[gpsState]}
            </div>
            <div style={{fontFamily:"'Share Tech Mono',monospace",fontSize:9,color:C.dimText,marginTop:2}}>
              {hasGps && `Updated ${ts()}`}
              {gpsState===GPS_STATE.DENIED && "Enable location in browser settings"}
              {gpsState===GPS_STATE.ERROR  && "Check device GPS / browser permissions"}
              {gpsState===GPS_STATE.IDLE   && "Tap REQUEST GPS to start"}
            </div>
          </div>
          {/* Action button */}
          <div style={{marginLeft:"auto"}}>
            {(gpsState===GPS_STATE.IDLE||gpsState===GPS_STATE.ERROR||gpsState===GPS_STATE.DENIED) && (
              <button onClick={onRequest} style={{
                padding:"6px 12px",background:C.dimGreen,
                border:`1px solid ${C.green}`,borderRadius:3,
                color:C.green,fontFamily:"'Share Tech Mono',monospace",
                fontSize:10,cursor:"pointer",letterSpacing:1,
              }}>REQUEST GPS</button>
            )}
            {(gpsState===GPS_STATE.REQ||gpsState===GPS_STATE.LOCKED) && (
              <button onClick={onStop} style={{
                padding:"6px 12px",background:"none",
                border:`1px solid ${C.border}`,borderRadius:3,
                color:C.dimText,fontFamily:"'Share Tech Mono',monospace",
                fontSize:10,cursor:"pointer",
              }}>STOP</button>
            )}
          </div>
        </div>

        {/* Fix data cards */}
        {hasGps && (
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
            {infoCard("LATITUDE",  gps.lat.toFixed(6), C.green)}
            {infoCard("LONGITUDE", gps.lng.toFixed(6), C.green)}
            {infoCard("ACCURACY",  fmtAccuracy(gps.accuracy), gps.accuracy<15?C.green:gps.accuracy<50?C.amber:C.red)}
            {gps.altitude!=null && infoCard("ALTITUDE", `${gps.altitude.toFixed(0)}m`, C.text)}
            {gps.speed!=null    && infoCard("SPEED",    fmtSpeed(gps.speed), C.text)}
            {gps.heading!=null  && infoCard("HEADING",  fmtHeading(gps.heading), C.text)}
          </div>
        )}
      </div>

      {/* Map */}
      {gpsPoints.length > 0 ? renderMap() : (
        <div style={{
          margin:"20px 12px",padding:"20px",
          border:`1px dashed ${C.border}`,borderRadius:4,
          textAlign:"center",fontFamily:"'Share Tech Mono',monospace",
        }}>
          <div style={{fontSize:28,opacity:0.15,marginBottom:8}}>⌖</div>
          <div style={{color:C.muted,fontSize:11}}>NO GPS-TAGGED DETECTIONS</div>
          <div style={{color:C.dimText,fontSize:9,marginTop:4}}>
            {hasGps
              ? "Detections will be tagged as they arrive"
              : "Acquire GPS lock first, then connect ESP32"}
          </div>
        </div>
      )}

      {/* Track history */}
      {gpsHistory.length > 1 && (
        <div style={{padding:"8px 12px 0",fontFamily:"'Share Tech Mono',monospace",fontSize:9,color:C.dimText}}>
          TRACK: {gpsHistory.length} pts ·{" "}
          {haversineM(gpsHistory[0], gpsHistory[gpsHistory.length-1]).toFixed(0)}m from start
        </div>
      )}
    </div>
  );
}

// ─── LogPanel ──────────────────────────────────────────────────────────────
function LogPanel({ logs }) {
  const ref = useRef(null);
  useEffect(() => { if(ref.current) ref.current.scrollTop=ref.current.scrollHeight; }, [logs]);
  return (
    <div ref={ref} style={{flex:1,overflowY:"auto",padding:"6px 10px",
      fontFamily:"'Share Tech Mono',monospace",fontSize:10,color:C.dimText,lineHeight:1.7}}>
      {logs.map((l,i)=>(
        <div key={i} style={{color:l.type==="err"?C.red:l.type==="ok"?C.green:l.type==="gps"?C.blue:C.dimText}}>
          <span style={{opacity:0.4}}>[{l.ts}] </span>{l.msg}
        </div>
      ))}
    </div>
  );
}

// ─── Main App ──────────────────────────────────────────────────────────────
export default function FlockYouDashboard() {
  const [tab, setTab] = useState("feed");
  const [connected, setConnected]   = useState(false);
  const [demoMode, setDemoMode]     = useState(false);
  const [portName, setPortName]     = useState("");
  const [detections, setDetections] = useState([]);
  const [logs, setLogs] = useState([
    { ts: ts(), msg: "FLOCK-YOU DASHBOARD v2.2 // ANDROID + GPS", type:"ok" },
    { ts: ts(), msg: "→ MAP tab: tap REQUEST GPS to enable phone GPS", type:"gps" },
    { ts: ts(), msg: "→ CONNECT USB to attach ESP32 via USB-OTG", type:"" },
  ]);

  // GPS
  const [gpsState, setGpsState]       = useState(GPS_STATE.IDLE);
  const [gps, setGps]                 = useState(null);       // current fix
  const [gpsHistory, setGpsHistory]   = useState([]);         // track log
  const gpsRef = useRef(null);         // live ref so ingest() always sees latest
  const gpsWatchRef = useRef(null);
  const gpsStateRef = useRef(GPS_STATE.IDLE);

  // keep refs in sync
  useEffect(() => { gpsRef.current = gps; }, [gps]);
  useEffect(() => { gpsStateRef.current = gpsState; }, [gpsState]);

  const readerRef   = useRef(null);
  const portRef     = useRef(null);
  const demoTimer   = useRef(null);
  const audioCtxRef = useRef(null);

  // CSS
  useEffect(() => {
    const el = document.createElement("style");
    el.textContent = GLOBAL_CSS;
    document.head.appendChild(el);
    return () => document.head.removeChild(el);
  }, []);

  const addLog = useCallback((msg, type="") => {
    setLogs(prev => [...prev.slice(-300), { ts: ts(), msg, type }]);
  }, []);

  // ── GPS ──
  const startGps = useCallback(() => {
    if (!navigator.geolocation) {
      addLog("Geolocation API not available in this browser", "err");
      setGpsState(GPS_STATE.ERROR);
      return;
    }
    setGpsState(GPS_STATE.REQ);
    addLog("Requesting GPS permission…", "gps");

    const onSuccess = (pos) => {
      const fix = {
        lat:      pos.coords.latitude,
        lng:      pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        altitude: pos.coords.altitude,
        heading:  pos.coords.heading,
        speed:    pos.coords.speed,
        ts:       pos.timestamp,
      };
      setGps(fix);
      setGpsState(GPS_STATE.LOCKED);
      setGpsHistory(prev => {
        const last = prev[prev.length-1];
        // only add if moved >3m or first point
        if (!last || haversineM(last, fix) > 3) return [...prev.slice(-500), fix];
        return prev;
      });
      if (gpsStateRef.current !== GPS_STATE.LOCKED) {
        addLog(`GPS lock acquired — accuracy ${fmtAccuracy(fix.accuracy)}`, "gps");
      }
    };

    const onError = (err) => {
      if (err.code === 1) {
        setGpsState(GPS_STATE.DENIED);
        addLog("GPS permission denied — enable location in browser settings", "err");
      } else {
        setGpsState(GPS_STATE.ERROR);
        addLog(`GPS error: ${err.message}`, "err");
      }
    };

    const opts = { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 };
    gpsWatchRef.current = navigator.geolocation.watchPosition(onSuccess, onError, opts);
  }, [addLog]);

  const stopGps = useCallback(() => {
    if (gpsWatchRef.current != null) {
      navigator.geolocation.clearWatch(gpsWatchRef.current);
      gpsWatchRef.current = null;
    }
    setGpsState(GPS_STATE.IDLE);
    setGps(null);
    addLog("GPS stopped", "gps");
  }, [addLog]);

  // ── Beep ──
  const beep = useCallback((freq=880, dur=80, vol=0.15) => {
    try {
      if (!audioCtxRef.current) audioCtxRef.current = new (window.AudioContext||window.webkitAudioContext)();
      const ctx = audioCtxRef.current;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime+dur/1000);
      osc.start(); osc.stop(ctx.currentTime+dur/1000);
    } catch {}
  }, []);

  // ── Ingest ──
  const ingest = useCallback((obj) => {
    const currentGps = obj._demo_gps || gpsRef.current;
    const det = { ...obj, _ts: ts(), _gps: currentGps ? { ...currentGps } : null };
    delete det._demo_gps;
    setDetections(prev => [det, ...prev].slice(0, 500));
    const isHP = det.detection_method === "wifi_wildcard_probe";
    if (isHP) { beep(1200,120,0.2); setTimeout(()=>beep(1600,80,0.15),130); }
    else beep(660,60,0.1);
    addLog(
      `${isHP?"▲ ":""}${det.mac_address} [${det.detection_method}] rssi=${det.rssi}`
      + (det._gps ? ` ⌖${det._gps.lat.toFixed(4)},${det._gps.lng.toFixed(4)}` : ""),
      isHP ? "err" : "ok"
    );
  }, [beep, addLog]);

  // ── Serial ──
  const connectSerial = async () => {
    if (!("serial" in navigator)) {
      addLog("Web Serial not available — use Chrome on Android with USB-OTG", "err"); return;
    }
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      portRef.current = port; setConnected(true); setPortName("USB SERIAL");
      addLog("Serial port opened @ 115200 baud", "ok");
      const decoder = new TextDecoderStream();
      port.readable.pipeTo(decoder.writable);
      const reader = decoder.readable.getReader();
      readerRef.current = reader;
      let buf = "";
      (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += value;
            const lines = buf.split("\n"); buf = lines.pop();
            for (const line of lines) {
              if (!line.trim()) continue;
              const obj = parseJsonLine(line);
              if (obj) ingest(obj);
              else addLog(`RAW: ${line.slice(0,80)}`);
            }
          }
        } catch(e) { addLog(`Serial error: ${e.message}`,"err"); setConnected(false); }
      })();
    } catch(e) { addLog(`Connect failed: ${e.message}`,"err"); }
  };

  const disconnectSerial = async () => {
    try { if(readerRef.current){await readerRef.current.cancel();readerRef.current=null;} } catch{}
    try { if(portRef.current){await portRef.current.close();portRef.current=null;} } catch{}
    setConnected(false); setPortName("");
    addLog("Serial disconnected");
  };

  // ── Demo ──
  const startDemo = () => {
    demoIdx = 0; demoLat = 42.3601; demoLng = -83.0000;
    setDemoMode(true);
    addLog("DEMO MODE — simulated detections with GPS scatter", "ok");
    demoTimer.current = setInterval(() => {
      const obj = parseJsonLine(nextDemoLine());
      if (obj) ingest(obj);
    }, 1800);
  };
  const stopDemo = () => { clearInterval(demoTimer.current); setDemoMode(false); addLog("Demo stopped"); };

  // cleanup
  useEffect(() => () => {
    clearInterval(demoTimer.current);
    if(gpsWatchRef.current!=null) navigator.geolocation.clearWatch(gpsWatchRef.current);
  }, []);

  // ── Export ──
  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(detections,null,2)],{type:"application/json"});
    const a = document.createElement("a"); a.href=URL.createObjectURL(blob);
    a.download=`flock-${Date.now()}.json`; a.click();
  };
  const exportCSV = () => {
    const hdr = "timestamp,mac,method,rssi,channel,lat,lng,accuracy,altitude,speed,heading\n";
    const rows = detections.map(d=>
      [d._ts,d.mac_address,d.detection_method,d.rssi,d.channel||"",
       d._gps?.lat||"",d._gps?.lng||"",d._gps?.accuracy||"",
       d._gps?.altitude||"",d._gps?.speed||"",d._gps?.heading||""].join(",")
    ).join("\n");
    const blob = new Blob([hdr+rows],{type:"text/csv"});
    const a = document.createElement("a"); a.href=URL.createObjectURL(blob);
    a.download=`flock-${Date.now()}.csv`; a.click();
  };
  const clearAll = () => { setDetections([]); addLog("Detection table cleared"); };

  // stats
  const highConf  = detections.filter(d=>d.detection_method==="wifi_wildcard_probe").length;
  const uniqueMacs= new Set(detections.map(d=>d.mac_address)).size;
  const gpsTagged = detections.filter(d=>d._gps).length;

  const tabStyle = t => ({
    flex:1, textAlign:"center", padding:"10px 4px", fontSize:10,
    fontFamily:"'Share Tech Mono',monospace", letterSpacing:1, cursor:"pointer",
    color: tab===t?C.green:C.muted, background:"none", border:"none",
    borderBottom: tab===t?`2px solid ${C.green}`:"2px solid transparent",
    transition:"color 0.15s",
  });

  return (
    <div style={{display:"flex",flexDirection:"column",height:"100dvh",background:C.bg,userSelect:"none"}}>

      {/* Header */}
      <div style={{padding:"10px 14px 6px",background:C.surface,
        borderBottom:`1px solid ${C.border}`,position:"relative",overflow:"hidden"}}>
        <div className="scanline"/>
        <div style={{display:"flex",alignItems:"baseline",gap:10}}>
          <span style={{fontFamily:"'Share Tech Mono',monospace",fontSize:18,color:C.green,letterSpacing:2}}>
            FLOCK-YOU
          </span>
          <span style={{fontFamily:"'Share Tech Mono',monospace",fontSize:10,color:C.dimText,letterSpacing:1}}>
            v2.2 // ANDROID
          </span>
        </div>
        <div style={{display:"flex",gap:8,marginTop:6,flexWrap:"wrap"}}>
          {[
            {label:"TOTAL",   val:detections.length, color:C.text},
            {label:"UNIQUE",  val:uniqueMacs,         color:C.amber},
            {label:"HI-CONF", val:highConf,           color:C.red},
            {label:"GPS-TAG", val:gpsTagged,          color:C.blue},
          ].map(s=>(
            <div key={s.label} style={{background:C.bg,border:`1px solid ${C.border}`,
              borderRadius:3,padding:"2px 8px",fontFamily:"'Share Tech Mono',monospace",fontSize:10}}>
              <span style={{color:s.color,fontSize:13,fontWeight:700}}>{s.val}</span>
              <span style={{color:C.dimText,marginLeft:4}}>{s.label}</span>
            </div>
          ))}
        </div>
      </div>

      <StatusBar connected={connected} demoMode={demoMode} port={portName}
        gpsState={gpsState} gps={gps} total={detections.length} onClear={clearAll}/>

      {/* Tabs */}
      <div style={{display:"flex",background:C.surface,borderBottom:`1px solid ${C.border}`}}>
        {[["feed","FEED"],["table","TABLE"],["map","MAP ⌖"],["log","LOG"]].map(([k,l])=>(
          <button key={k} style={tabStyle(k)} onClick={()=>setTab(k)}>{l}</button>
        ))}
      </div>

      {/* Content */}
      <div style={{flex:1,overflowY:"auto",position:"relative"}}>
        {tab==="feed" && (
          detections.length===0
            ? <div style={{display:"flex",flexDirection:"column",alignItems:"center",
                justifyContent:"center",height:"100%",gap:12,
                fontFamily:"'Share Tech Mono',monospace"}}>
                <span style={{fontSize:40,opacity:0.12}}>📡</span>
                <span style={{color:C.muted,fontSize:12}}>AWAITING DETECTIONS</span>
                <span style={{color:C.dimText,fontSize:10}}>Connect ESP32 or tap DEMO</span>
              </div>
            : detections.map((d,i)=><DetectionRow key={i} det={d}/>)
        )}
        {tab==="table" && <MacTable detections={detections}/>}
        {tab==="map"   && (
          <GpsPanel gpsState={gpsState} gps={gps} gpsHistory={gpsHistory}
            onRequest={startGps} onStop={stopGps} detections={detections}/>
        )}
        {tab==="log"   && <LogPanel logs={logs}/>}
      </div>

      {/* Action bar */}
      <div style={{background:C.surface,borderTop:`1px solid ${C.border}`,
        padding:"8px 10px",display:"flex",gap:7,flexWrap:"wrap"}}>
        {!connected && !demoMode && (
          <button onClick={connectSerial} style={{flex:2,padding:"10px",
            background:C.dimGreen,border:`1px solid ${C.green}`,borderRadius:4,
            color:C.green,fontFamily:"'Share Tech Mono',monospace",
            fontSize:12,letterSpacing:1,cursor:"pointer"}}>⚡ CONNECT USB</button>
        )}
        {connected && (
          <button onClick={disconnectSerial} style={{flex:2,padding:"10px",
            background:C.dimRed,border:`1px solid ${C.red}`,borderRadius:4,
            color:C.red,fontFamily:"'Share Tech Mono',monospace",
            fontSize:12,letterSpacing:1,cursor:"pointer"}}>✕ DISCONNECT</button>
        )}
        {!demoMode && !connected && (
          <button onClick={startDemo} style={{flex:1,padding:"10px",
            background:C.bg,border:`1px solid ${C.border}`,borderRadius:4,
            color:C.dimText,fontFamily:"'Share Tech Mono',monospace",
            fontSize:12,letterSpacing:1,cursor:"pointer"}}>▷ DEMO</button>
        )}
        {demoMode && (
          <button onClick={stopDemo} style={{flex:1,padding:"10px",
            background:C.bg,border:`1px solid ${C.amber}`,borderRadius:4,
            color:C.amber,fontFamily:"'Share Tech Mono',monospace",
            fontSize:12,letterSpacing:1,cursor:"pointer"}}>■ STOP</button>
        )}
        <button onClick={exportJSON} disabled={!detections.length} style={{
          padding:"10px 11px",background:C.bg,border:`1px solid ${C.border}`,borderRadius:4,
          color:detections.length?C.dimText:C.muted,fontFamily:"'Share Tech Mono',monospace",
          fontSize:11,cursor:detections.length?"pointer":"default"}}>JSON</button>
        <button onClick={exportCSV} disabled={!detections.length} style={{
          padding:"10px 11px",background:C.bg,border:`1px solid ${C.border}`,borderRadius:4,
          color:detections.length?C.dimText:C.muted,fontFamily:"'Share Tech Mono',monospace",
          fontSize:11,cursor:detections.length?"pointer":"default"}}>CSV</button>
      </div>
    </div>
  );
}
