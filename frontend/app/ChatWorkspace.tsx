"use client";
import { useEffect, useRef, useState } from "react";

type Profile = { name: string; city: string; diet: string; allergens: string[]; default_budget: number };
type Line = { role: "user" | "assistant"; content: string; trace?: { tool: string; ok: boolean; running?: boolean }[] };
type Confirmation = { items: { name: string; quantity: number; line_total?: number; unit_price?: number }[]; subtotal: number; delivery_fee: number; tax: number; total_amount: number; delivery_eta_mins?: number; restaurant_name?: string; requires_high_value_confirm: boolean; over_budget?: boolean; budget_amount?: number; over_budget_by?: number };
type Props = {
  open: boolean; profile: Profile | null; userId: string | null; count: number; orders: OrderSummary[];
  lines: Line[]; setLines: (lines: Line[]) => void;
  input: string; setInput: (s: string) => void; busy: boolean; error: string;
  confirmation: Confirmation | null; second: boolean; onSend: (e: React.FormEvent) => void;
  placedOrder: { orderId: string; eta: number } | null; onTrackPlaced: () => void;
  onConfirm: () => void; onDismiss: () => void; onBack: () => void; onCart: () => void; onProfile: () => void;
  onHistory: () => void; onTrack: (id: string) => void; onReorder: (items: OrderSummary["items"]) => void;
};
type OrderSummary = { id: string; status: string; items: { dish_id?: string; name: string; quantity: number }[]; total_amount: number; delivery_eta_mins: number; created_at: string };
type SavedChat = { id: string; title: string; messages: Line[]; updatedAt: string };
type SpeechRecognitionResultLike = { [index: number]: { transcript: string }; isFinal: boolean };
type SpeechRecognitionLike = {
  lang: string; interimResults: boolean; onresult: ((event: { results: SpeechRecognitionResultLike[] }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null; start: () => void; stop: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => part.startsWith("**") && part.endsWith("**") ?
    <strong key={i}>{part.slice(2,-2)}</strong> : <span key={i}>{part}</span>);
}
function Markdown({ text }: { text: string }) {
  return <div className="reply-markdown">{text.split(/\n\s*\n/).map((block, i) => {
    const rows = block.split("\n");
    if (rows.every(r => /^\s*[-*] /.test(r))) return <ul key={i}>{rows.map((r,j) => <li key={j}>{inline(r.replace(/^\s*[-*] /,""))}</li>)}</ul>;
    return <p key={i}>{inline(block.replace(/^#{1,4} /gm, ""))}</p>;
  })}</div>;
}
function CartIcon() {
  return <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.1 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.4L21 8H6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/><circle cx="10" cy="19" r="1.4" fill="currentColor"/><circle cx="17" cy="19" r="1.4" fill="currentColor"/></svg>;
}
function SpeakerIcon({ active = false }: { active?: boolean }) {
  return <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/>{active ? <path d="m17 9 4 6m0-6-4 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/> : <><path d="M16 9a4 4 0 0 1 0 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/><path d="M18.5 6.5a8 8 0 0 1 0 11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></>}</svg>;
}
function MicIcon() {
  return <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="4" width="6" height="10" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3m-3 0h6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>;
}
function SidebarIcon() {
  return <svg className="ui-icon sidebar-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="5" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M9 5.5v13" stroke="currentColor" strokeWidth="1.6"/><circle cx="6.2" cy="12" r=".8" fill="currentColor"/></svg>;
}
function CheckoutCard({ confirmation, second, busy, onDismiss, onConfirm }: { confirmation: Confirmation; second: boolean; busy: boolean; onDismiss: () => void; onConfirm: () => void }) {
  return <section className="checkout-inline-card" aria-label="Review and place order">
    <div className="checkout-card-head"><div><span className="eyebrow">CHECKOUT</span><h3>Review &amp; Place Order</h3><p>{confirmation.restaurant_name || "Your selected kitchen"}</p></div><span className="eta-pill">◷ {confirmation.delivery_eta_mins ?? 0} min</span></div>
    <div className="checkout-dishes">{confirmation.items.map((item, index) => <div className="checkout-dish-row" key={index}><div><strong>{item.name}</strong><small>Qty {item.quantity}</small></div><strong>₹{item.line_total ?? (item.unit_price ?? 0) * item.quantity}</strong></div>)}</div>
    <div className="checkout-bill"><div className="review-row"><span>Subtotal</span><span>₹{confirmation.subtotal}</span></div><div className="review-row"><span>Delivery</span><span>₹{confirmation.delivery_fee}</span></div><div className="review-row"><span>Tax (5%)</span><span>₹{confirmation.tax}</span></div><div className="review-row checkout-total"><strong>Total</strong><strong>₹{confirmation.total_amount}</strong></div></div>
    {confirmation.over_budget && <p className="review-warning">₹{confirmation.over_budget_by} over your ₹{confirmation.budget_amount} budget. You approved keeping all items.</p>}
    {confirmation.requires_high_value_confirm && <p className="review-warning">{second ? "Confirm once more to place this high-value order." : "Orders above ₹2,000 require a second confirmation."}</p>}
    <div className="checkout-card-actions"><button onClick={onDismiss}>Cancel</button><button className="orange checkout-confirm" disabled={busy} onClick={onConfirm}>{busy ? "Placing…" : confirmation.requires_high_value_confirm && !second ? "Continue to second confirmation →" : "Confirm & Place Order →"}</button></div>
  </section>;
}
function OrderPlacedInline({ eta, onTrack }: { eta: number; onTrack: () => void }) {
  return <section className="order-celebration inline-celebration"><div className="celebration-badge"><span>✓</span><i>·</i><b>✦</b><em>·</em></div><h2>Order Placed!</h2><p className="celebration-subtitle">Thank you for your order. Your food will be delivered soon.</p><div className="celebration-divider"/><span className="muted">Estimated Delivery</span><strong className="celebration-eta">{eta} – {eta + 10} minutes</strong><button className="orange celebration-track" onClick={onTrack}>Track Your Order</button><p className="celebration-footer">Enjoy your meal!</p></section>;
}
const suggestions = ["Jain-friendly options", "Build a meal within my budget", "Suggest for right now's weather", "Show me something comforting"];

export default function ChatWorkspace(p: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  useEffect(() => { if (window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(false); }, []);
  const [recent, setRecent] = useState<SavedChat[]>([]);
  const [activeChatId, setActiveChatId] = useState("");
  const [readyForUser, setReadyForUser] = useState<string | null>(null);
  const [sidebarTab, setSidebarTab] = useState<"chats" | "orders">("chats");
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [speakingLine, setSpeakingLine] = useState<number | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  useEffect(() => {
    const w = window as SpeechWindow;
    setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);
  useEffect(() => {
    if (!p.userId) {
      setRecent([]); setActiveChatId(""); setReadyForUser(null);
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(`twiggy_chats_${p.userId}`) || "[]") as SavedChat[];
      const sorted = saved.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 10);
      setRecent(sorted);
      const latest = sorted[0];
      if (latest) { setActiveChatId(latest.id); p.setLines(latest.messages); }
      else { setActiveChatId(crypto.randomUUID()); p.setLines([]); }
    } catch {
      setRecent([]); setActiveChatId(crypto.randomUUID()); p.setLines([]);
    }
    setReadyForUser(p.userId);
  }, [p.userId]);
  useEffect(() => {
    if (!p.userId || readyForUser !== p.userId || !activeChatId || !p.lines.length) return;
    const current = recent.find(chat => chat.id === activeChatId);
    const firstPrompt = p.lines.find(line => line.role === "user")?.content || "New chat";
    const next: SavedChat = { id: activeChatId, title: firstPrompt.slice(0, 64),
      messages: p.lines, updatedAt: new Date().toISOString() };
    const saved = [next, ...recent.filter(chat => chat.id !== activeChatId)]
      .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 10);
    if (!current || current.messages !== p.lines) setRecent(saved);
  }, [p.lines, p.userId, readyForUser, activeChatId]);
  useEffect(() => {
    if (p.userId && readyForUser === p.userId) localStorage.setItem(`twiggy_chats_${p.userId}`, JSON.stringify(recent.slice(0,10)));
  }, [recent, p.userId, readyForUser]);
  useEffect(() => { if (p.open) end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [p.lines, p.confirmation, p.busy, p.open]);
  useEffect(() => () => {
    recognition.current?.stop();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);
  const startListening = () => {
    if (p.busy || ("speechSynthesis" in window && window.speechSynthesis.speaking)) return;
    const speechWindow = window as SpeechWindow;
    const Constructor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Constructor) return;
    if (listening) { recognition.current?.stop(); return; }
    const active = new Constructor();
    recognition.current = active;
    active.lang = "en-IN";
    active.interimResults = true;
    active.onresult = event => {
      const text = Array.from(event.results).map(result => result[0].transcript).join("");
      p.setInput(text);
      if (Array.from(event.results).some(result => result.isFinal)) {
        active.stop();
        setListening(false);
      }
    };
    active.onerror = () => setListening(false);
    active.onend = () => setListening(false);
    setListening(true);
    active.start();
  };
  const submitMessage = (event: React.FormEvent) => {
    recognition.current?.stop();
    setListening(false);
    p.onSend(event);
  };
  const speakLine = (lineIndex: number, text: string) => {
    if (!("speechSynthesis" in window)) return;
    recognition.current?.stop(); setListening(false);
    if (speakingLine === lineIndex && window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel(); setSpeakingLine(null); return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
    utterance.onend = () => setSpeakingLine(null);
    utterance.onerror = () => setSpeakingLine(null);
    setSpeakingLine(lineIndex); window.speechSynthesis.speak(utterance);
  };
  if (!p.open) return null;
  const lastAssistantIndex = p.lines.reduce((last, line, index) => line.role === "assistant" ? index : last, -1);
  const newChat = () => {
    const id = crypto.randomUUID();
    setActiveChatId(id);
    setRecent(old => [{ id, title: "New chat", messages: [], updatedAt: new Date().toISOString() }, ...old].slice(0,10));
    p.setLines([]); p.setInput(""); p.onDismiss();
  };
  return <div className="chat-workspace">
    {sidebarOpen && <button className="chat-scrim" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)}/>}
    {sidebarOpen && <aside className="chat-sidebar visible">
      <div className="sidebar-top">
        <div className="chat-brand"><span className="mark">T</span><strong>Twiggy Genie</strong><button className="sidebar-toggle" aria-label="Close sidebar" title="Close sidebar" onClick={() => setSidebarOpen(false)}><SidebarIcon /></button></div>
        <button className="back-link" onClick={p.onBack}>← Back to Restaurants</button>
        <button className="new-chat" onClick={newChat}>＋ New chat</button>
      </div>
      <div className="sidebar-tabs" role="tablist" aria-label="Sidebar content">
        <button role="tab" aria-selected={sidebarTab === "chats"} className={sidebarTab === "chats" ? "selected" : ""} onClick={() => setSidebarTab("chats")}>Chats</button>
        <button role="tab" aria-selected={sidebarTab === "orders"} className={sidebarTab === "orders" ? "selected" : ""} onClick={() => { setSidebarTab("orders"); p.onHistory(); }}>Orders</button>
      </div>
      <div className="sidebar-scroll">{sidebarTab === "chats" ? <><div className="recent-label">Recent chats</div>
      <div className="recent-list">{recent.map(session => <div className={"recent-chat " + (session.id === activeChatId ? "active" : "")} key={session.id}>
        <button onClick={() => { setActiveChatId(session.id); p.setLines(session.messages); p.onDismiss(); }}>{session.title}</button>
        <button className="delete-chat" aria-label={"Delete " + session.title} onClick={() => {
          setRecent(old => old.filter(chat => chat.id !== session.id));
          if (activeChatId === session.id) { setActiveChatId(crypto.randomUUID()); p.setLines([]); p.onDismiss(); }
      }}>×</button></div>)}</div></> : <div className="sidebar-orders"><div className="recent-label">Order history</div>
        {!p.orders.length && <p className="sidebar-empty">Your orders will appear here.</p>}
        {p.orders.map(order => <article className="sidebar-order" key={order.id}>
          <div className="sidebar-order-head"><span className={`order-status-dot ${order.status.toLowerCase()}`} /><strong>{order.status.replaceAll("_", " ")}</strong></div>
          <p>{order.items.slice(0,2).map(item => item.name).join(", ")}{order.items.length > 2 ? ` +${order.items.length - 2}` : ""}</p>
          <div className="sidebar-order-foot"><strong>₹{order.total_amount}</strong><div>
            <button aria-label="Track order" title="Track order" onClick={() => p.onTrack(order.id)}>↗</button>
            <button aria-label="Reorder" title="Reorder" onClick={() => p.onReorder(order.items)}>⟳</button>
          </div></div>
        </article>)}</div>}</div>
      <button className="chat-profile" onClick={p.onProfile}>
        <strong>{p.profile?.name || "Your profile"}</strong>
        <span>{p.profile ? `${p.profile.city} · ${p.profile.diet} · ₹${p.profile.default_budget}` : "Sign in to set preferences"}</span>
        {!!p.profile?.allergens.length && <span>Allergens: {p.profile.allergens.join(", ")}</span>}
      </button>
    </aside>}
    <section className="chat-main">
      <header className="chat-top"><div>{!sidebarOpen && <button className="sidebar-toggle chat-sidebar-reopen" aria-label="Open sidebar" title="Open sidebar" onClick={() => setSidebarOpen(true)}><SidebarIcon /></button>}</div>
        <button className="cart-pill" onClick={p.onCart}><CartIcon /><span>Cart · {p.count}</span></button></header>
      <div className="chat-scroll"><div className="chat-column">
        {!p.lines.length && <div className="chat-welcome">
          <span className="welcome-mark">✦</span>
          <h1>{p.profile?.name ? `What are you craving, ${p.profile.name}?` : "What are you craving tonight?"}</h1>
          <p>Discover kitchens and build a meal around your preferences.</p>
          <div className="suggestions">{suggestions.map(s => <button key={s} onClick={() => p.setInput(s)}>{s}<span>↗</span></button>)}</div>
        </div>}
        {p.lines.map((line, i) => <article className={"chat-line " + line.role} key={i}>
          {line.role === "assistant" && <div className="genie-name">✦ Genie <button className={speakingLine === i ? "message-speaker active" : "message-speaker"} onClick={() => speakLine(i, line.content)} aria-label={speakingLine === i ? "Stop reading reply" : "Read reply aloud"} title={speakingLine === i ? "Stop speaking" : "Read this reply aloud"}><SpeakerIcon active={speakingLine === i}/></button></div>}
          {line.role === "user" ? <div className="user-bubble">{line.content}</div> : <Markdown text={line.content}/>}
          {!!line.trace?.length && <details className="tool-activity"><summary>Tool activity ({line.trace.length})</summary>
            {line.trace.map((t,j) => <span className="pill" key={j}>{t.tool} {t.running ? "…" : t.ok ? "✓" : "!"}</span>)}</details>}
          {line.role === "assistant" && i === lastAssistantIndex && p.confirmation && <CheckoutCard confirmation={p.confirmation} second={p.second} busy={p.busy} onDismiss={p.onDismiss} onConfirm={p.onConfirm} />}
          {line.role === "assistant" && i === lastAssistantIndex && p.placedOrder && <OrderPlacedInline eta={p.placedOrder.eta} onTrack={p.onTrackPlaced} />}
        </article>)}
        {lastAssistantIndex < 0 && p.confirmation && <CheckoutCard confirmation={p.confirmation} second={p.second} busy={p.busy} onDismiss={p.onDismiss} onConfirm={p.onConfirm} />}
        {lastAssistantIndex < 0 && p.placedOrder && <OrderPlacedInline eta={p.placedOrder.eta} onTrack={p.onTrackPlaced} />}
        <div ref={end}/>
      </div></div>
      <div className="composer-wrap"><form className="composer" onSubmit={submitMessage}>
        {speechSupported &&
          <button type="button" disabled={p.busy || (("speechSynthesis" in window) && window.speechSynthesis.speaking)} className={listening ? "mic-button listening" : "mic-button"} onClick={startListening}
            aria-label={listening ? "Stop listening" : "Speak your request"} title={listening ? "Listening…" : "Speak your request"}><MicIcon /></button>}
        <input value={p.input} onChange={e => p.setInput(e.target.value)} placeholder="Ask Genie about your next meal…" aria-label="Message Genie"/>
        <button disabled={p.busy || !p.input.trim()} aria-label="Send message">{p.busy ? <span className="spinner"/> : "↑"}</button>
      </form><div className="composer-foot"><p>{listening ? "Listening… speak in English or Hinglish" : "Genie enforces your saved diet, allergen, and budget guardrails."}</p></div>
      {p.error && <p role="alert">{p.error}</p>}</div>
    </section>
  </div>;
}
