"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import FoodArt from "../../FoodArt";
import { supabase } from "../../../lib/supabase";

const API = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
type MenuDish = { id: string; name: string; price: number; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[] };
type GroupItem = { id?: string; item_id?: string; dish_id: string; name: string; unit_price: number; line_total: number; quantity: number; added_by_name: string };
type GroupOrder = { code: string; status: string; restaurant_id: string; restaurant_name: string; city: string; items: GroupItem[]; menu: MenuDish[]; subtotal: number; delivery_fee: number; tax: number; total: number };
type ApiReply = { cart?: unknown; skipped?: { dish_id: string; name: string; reason: string }[] } & Partial<GroupOrder>;

async function request<T>(path: string, method = "GET", body?: unknown, authenticated = false): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (authenticated) {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
  }
  const response = await fetch(API + path, { method, headers,
    body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const data = await response.json() as ApiReply;
  if (!response.ok) throw new Error("This group order link is no longer active");
  return data as T;
}

export default function SharedGroupOrderPage() {
  const params = useParams<{ code: string }>();
  const code = params.code;
  const [order, setOrder] = useState<GroupOrder | null>(null);
  const [active, setActive] = useState(true);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busyDish, setBusyDish] = useState("");
  const load = useCallback(async () => {
    try {
      const result = await request<GroupOrder>("/api/group-orders/" + code);
      setOrder(result); setActive(result.status === "OPEN");
    } catch { setActive(false); }
  }, [code]);
  useEffect(() => {
    setName(localStorage.getItem("twiggy_group_name") || "");
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [load]);
  const grouped = useMemo(() => {
    const groups = new Map<string, GroupItem[]>();
    for (const item of order?.items || []) groups.set(item.added_by_name, [...(groups.get(item.added_by_name) || []), item]);
    return [...groups.entries()];
  }, [order]);
  const add = async (dish: MenuDish) => {
    if (!name.trim()) { setError("Enter your name before adding a dish."); return; }
    setBusyDish(dish.id); setError("");
    try {
      localStorage.setItem("twiggy_group_name", name.trim());
      setOrder(await request<GroupOrder>("/api/group-orders/" + code + "/items", "POST",
        { dish_id: dish.id, quantity: 1, added_by_name: name.trim() }));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add this dish"); }
    finally { setBusyDish(""); }
  };
  const remove = async (item: GroupItem) => {
    const id = item.id || item.item_id;
    const yourName = name.trim();
    if (!id || !yourName || item.added_by_name.trim().toLowerCase() !== yourName.toLowerCase()) return;
    try { setOrder(await request<GroupOrder>("/api/group-orders/" + code + "/items/" + id +
      "?added_by_name=" + encodeURIComponent(yourName), "DELETE")); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not remove item"); }
  };
  if (!active || !order || order.status !== "OPEN") return <main className="group-page"><section className="group-inactive">
    <span className="welcome-mark">✦</span><h1>This group order link is no longer active</h1>
    <p>The host may have closed the order.</p></section></main>;
  return <main className="group-page">
    <header className="group-page-header"><a className="group-wordmark" href="/">Twiggy Genie</a>
      <span className="history-status">Open</span></header>
    <section className="group-restaurant"><div><span className="eyebrow">ORDER TOGETHER</span>
      <h1>{order.restaurant_name}</h1><p>{order.city} · Add a dish to the shared basket.</p></div><div className="group-restaurant-art"><FoodArt variant={1}/></div></section>
    <label className="group-name">Your name<input required value={name} onChange={e => setName(e.target.value)} placeholder="How should friends see your items?" /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="group-layout"><section><div className="row"><h2>Menu</h2><span className="muted">{order.menu.length} dishes</span></div>
      <div className="group-menu">{order.menu.map(dish => <article className="group-dish" key={dish.id}>
        <span className={dish.veg_type === "veg" ? "diet-dot veg-dot" : "diet-dot meat-dot"} aria-label={dish.veg_type}/>
        <div className="group-dish-info"><strong>{dish.name}</strong><span>Spice {dish.spice_level}/5{dish.jain_friendly ? " · Jain friendly" : ""}</span>
          {!!dish.allergens.length && <small>Allergens: {dish.allergens.join(", ")}</small>}</div>
        <strong>₹{dish.price}</strong><button className="add-dish" disabled={busyDish === dish.id} onClick={() => void add(dish)}>{busyDish === dish.id ? "…" : "+ Add"}</button>
      </article>)}</div></section>
      <aside className="group-basket"><h2>Group basket</h2>
        {!grouped.length && <p className="muted">No dishes yet. Add something from the menu.</p>}
        {grouped.map(([person, items]) => <section className="participant" key={person}><h3>{person}</h3>
          {items.map((item, i) => <div className="review-row" key={item.id || item.item_id || i}>
            <span>{item.name} × {item.quantity}</span><span>₹{item.line_total ?? item.unit_price * item.quantity}
              {name.trim() && item.added_by_name.trim().toLowerCase() === name.trim().toLowerCase() &&
                <button className="remove-group-item" aria-label={"Remove " + item.name} onClick={() => void remove(item)}>×</button>}</span></div>)}</section>)}
        <hr/><div className="review-row"><span>Subtotal</span><span>₹{order.subtotal}</span></div>
        <div className="review-row"><span>Delivery</span><span>₹{order.delivery_fee}</span></div>
        <div className="review-row"><span>Tax</span><span>₹{order.tax}</span></div>
        <div className="review-row"><strong>Total</strong><strong>₹{order.total}</strong></div>
      </aside></div>
  </main>;
}
