"use client";
import { useEffect, useState } from "react";

export type GroupOrder = {
  code: string; share_path: string; status: string; restaurant_id: string; restaurant_name: string; city: string;
  items: { id?: string; item_id?: string; dish_id: string; name?: string; dish_name?: string; unit_price?: number; price?: number; line_total?: number; quantity: number; added_by_name?: string }[];
  subtotal: number; delivery_fee: number; tax: number; total: number;
};
type Props = { order: GroupOrder; onClose: () => void; onSync: () => Promise<void>; onDelete: () => Promise<void> };

export default function GroupOrderModal({ order, onClose, onSync, onDelete }: Props) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const url = typeof window === "undefined" ? order.share_path : window.location.origin + order.share_path;
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  return <div className="overlay modal group-modal-backdrop" onClick={onClose}>
    <section className="group-modal" role="dialog" aria-modal="true" aria-label="Shareable public link" onClick={e => e.stopPropagation()}>
      <button className="group-close" onClick={onClose} aria-label="Close">×</button>
      <span className="eyebrow">TWIGGY GROUP ORDER</span>
      <h2>Shareable public link</h2>
      <p className="muted">{order.restaurant_name} · {order.city}</p>
      <div className="share-url"><span>{url}</span><button className="orange" onClick={async () => {
        await navigator.clipboard.writeText(url); setCopied(true);
      }}>{copied ? "✓ Link copied" : "Copy link"}</button></div>
      <p className="group-note">Public links can be reshared. Friends can add items to this order, and you can <button className="text-link" disabled={busy} onClick={async () => { setBusy(true); try { await onDelete(); onClose(); } finally { setBusy(false); } }}>delete</button> this link anytime.</p>
      {notice && <p className="review-warning">{notice}</p>}
      <div className="group-live"><div className="row"><h3>Live items</h3><span className="history-status">Live</span></div>
        {!order.items.length && <p className="muted">Waiting for the first dish.</p>}
        {order.items.map((item, i) => <div className="review-row" key={item.id || item.item_id || i}>
          <span>{item.name || item.dish_name} × {item.quantity}<small>{item.added_by_name ? ` · ${item.added_by_name}` : ""}</small></span>
          <span>₹{item.line_total ?? (item.unit_price ?? item.price ?? 0) * item.quantity}</span></div>)}
        <div className="review-row"><strong>Total</strong><strong>₹{order.total}</strong></div>
      </div>
      <button className="orange group-sync" disabled={busy || order.status !== "OPEN"} onClick={async () => {
        setBusy(true); setNotice("");
        try { await onSync(); onClose(); } catch (e) { setNotice(e instanceof Error ? e.message : "Could not sync group order"); }
        finally { setBusy(false); }
      }}>{busy ? "Working…" : "Sync to my cart"}</button>
    </section>
  </div>;
}
