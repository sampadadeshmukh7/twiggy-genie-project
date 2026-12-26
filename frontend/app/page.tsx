"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import FoodArt from "./FoodArt";
import AccountDrawer from "./AccountDrawer";
import ChatWorkspace from "./ChatWorkspace";
import GroupOrderModal, { type GroupOrder } from "./GroupOrderModal";

const API = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
const cities = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];
const diets = ["veg", "jain", "eggetarian", "nonveg"];

type Profile = { name: string; city: string; diet: string; allergens: string[]; default_budget: number; address?: string };
type Restaurant = { id: string; name: string; cuisine: string; city: string; rating: number; is_open: boolean; distance_km: number; delivery_eta_mins: number; price_band: number };
type Dish = { id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number };
type Cart = { items: { id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type?: string }[]; subtotal: number; delivery_fee: number; tax: number; total: number; delivery_eta_mins: number };
type Confirmation = { confirmation_id: string; total_amount: number; requires_high_value_confirm: boolean; subtotal: number; delivery_fee: number; tax: number; delivery_eta_mins: number; items: Cart["items"]; over_budget?: boolean; budget_amount?: number; over_budget_by?: number };
type ChatLine = { role: "user" | "assistant"; content: string; trace?: { tool: string; ok: boolean; running?: boolean }[] };
type OrderSummary = { id: string; status: string; items: { dish_id?: string; name: string; quantity: number; unit_price?: number; line_total?: number }[]; total_amount: number; delivery_eta_mins: number; created_at: string };

const empty: Cart = { items: [], subtotal: 0, delivery_fee: 0, tax: 0, total: 0, delivery_eta_mins: 0 };

function extractReplyText(reply: unknown): string {
  if (typeof reply === "string") return reply;
  if (Array.isArray(reply)) {
    return reply
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) return String((part as { text: unknown }).text);
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return String(reply ?? "");
}

const restaurantPhotoPools: Record<string, string[]> = {
  chinese: ["photo-1563245372-f21724e3856d", "photo-1525755662778-989d0524087e", "photo-1569718212165-3a8278d5f624"],
  "street food": ["photo-1601050690597-df0568f70950", "photo-1606491956689-2ea866880c84", "photo-1604908176997-125f25cc6f3d"],
  desserts: ["photo-1578985545062-69928b1d9587", "photo-1551024506-0bccd828d307", "photo-1488477181946-6428a0291777"],
  biryani: ["photo-1563379091339-03246963d51a", "photo-1589302168068-964664d93dc0", "photo-1633945274405-b6c8069047b0"],
  "south indian": ["photo-1668236543090-82eba5ee5976", "photo-1630383249896-424e482df921", "photo-1589301760014-d929f3979dbc"],
  "north indian": ["photo-1603894584373-5ac82b2ae398", "photo-1546833999-b9f581a1996d", "photo-1631452180519-c014fe946bc7"],
  mughlai: ["photo-1546833999-b9f581a1996d", "photo-1603894584373-5ac82b2ae398", "photo-1631452180519-c014fe946bc7"],
  "fast food": ["photo-1568901346375-23c9450c58cd", "photo-1571091718767-18b5b1457Add", "photo-1553979459-d2229ba7433a"],
  italian: ["photo-1473093295043-cdd812d0e601", "photo-1476224203421-9ac39bcb3327", "photo-1498579150354-977475b7ea0b"],
  cafe: ["photo-1484723091739-30a097e8f929", "photo-1495474472287-4d71bcdd2085", "photo-1509042239860-f550ce710b93"],
  healthy: ["photo-1512621776951-a57141f2eefd", "photo-1540420773420-3366772f4999", "photo-1498837167922-ddd27525d352"],
  bengali: ["photo-1603894584373-5ac82b2ae398", "photo-1547592180-85f173990554", "photo-1567188040759-fb8a883dc6d8"],
  punjabi: ["photo-1603894584373-5ac82b2ae398", "photo-1631452180519-c014fe946bc7", "photo-1546833999-b9f581a1996d"],
};
const defaultRestaurantPhotos = ["photo-1547592180-85f173990554", "photo-1546069901-ba9599a7e63c", "photo-1540189549336-e6e99c3679fe"];
function getRestaurantImage(cuisine: string, id: string) {
  const pool = restaurantPhotoPools[cuisine.trim().toLowerCase()] || defaultRestaurantPhotos;
  const suffix = id.match(/(\d+)$/)?.[1];
  const seed = suffix ? Number(suffix) : Array.from(id).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const photo = pool[((Number.isFinite(seed) ? seed : 0) % pool.length + pool.length) % pool.length];
  return `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=760&q=82`;
}

function RestaurantCover({ restaurant, fallbackVariant }: { restaurant: Restaurant; fallbackVariant: number }) {
  const [imageFailed, setImageFailed] = useState(false);
  return <div className="card-visual">
    {imageFailed ? <FoodArt variant={fallbackVariant} /> : <img className="restaurant-cover-image" src={getRestaurantImage(restaurant.cuisine, restaurant.id)} alt={`${restaurant.cuisine} from ${restaurant.name}`} loading="lazy" onError={() => setImageFailed(true)} />}
    <div className="card-visual-shade" />
    <span className="availability">{restaurant.is_open ? `Open · ${restaurant.delivery_eta_mins} min` : "Closed"}</span>
  </div>;
}

function responseConfirmation(data: Record<string, unknown>, previous: Confirmation | null, replyText: string): Confirmation | null {
  const toolPayloads = Array.isArray(data.tool_calls) ? data.tool_calls.flatMap(call => {
    if (!call || typeof call !== "object") return [];
    const result = call as Record<string, unknown>;
    return [result.result, result.output, result.response];
  }) : [];
  const candidates = [data.pending_confirmation, data.confirmation, data.preview, data.checkout, ...toolPayloads];
  const pending = candidates.find(value => value && typeof value === "object" && "items" in value && "total_amount" in value);
  if (pending) return pending as Confirmation;
  if (previous && /confirm your order.*checkout card|checkout card below/i.test(replyText)) return previous;
  return null;
}

async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || data.detail || "Request failed");
  return data as T;
}

function TrashIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="trash-svg"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v7m4-7v7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function OrderPlacedCard({ eta, onTrack }: { eta: number; onTrack: () => void }) {
  return <section className="order-celebration">
    <div className="celebration-badge"><span>✓</span><i>·</i><b>✦</b><em>·</em></div>
    <h2>Order Placed!</h2><p className="celebration-subtitle">Thank you for your order. Your food will be delivered soon.</p>
    <div className="celebration-divider" /><span className="muted">Estimated Delivery</span>
    <strong className="celebration-eta">{eta} – {eta + 10} minutes</strong>
    <button className="orange celebration-track" onClick={onTrack}>Track Your Order</button>
    <p className="celebration-footer">Enjoy your meal!</p>
  </section>;
}

function OrderTracker({ orderId, status, eta, busy, onBack, onCancel }: { orderId: string; status: string; eta: number; busy: boolean; onBack: () => void; onCancel: () => void }) {
  const steps = ["Order Confirmed", "Preparing Your Food", "Out for Delivery", "Delivered"];
  const statusIndex = status === "ACCEPTED" ? 0 : ["PLACED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].indexOf(status);
  return <section className="order-tracker-card">
    <button className="tracker-back" onClick={onBack}>← Track Your Order</button>
    <p className="tracker-order-id">Order #{orderId}</p>
    {status === "CANCELLED" ? <p className="review-warning">This order was cancelled.</p> : <div className="tracker-timeline">{steps.map((label, index) => {
      const completed = statusIndex > index || status === "DELIVERED";
      const current = statusIndex === index && status !== "DELIVERED";
      return <div className={`tracker-step ${completed ? "complete" : ""} ${current ? "current" : ""}`} key={label}>
        <span className="tracker-node">{completed ? "✓" : current ? <i /> : null}</span>
        <div><strong>{label}</strong>{current && <small>{status === "PLACED" || status === "ACCEPTED" ? "Your order is confirmed" : status === "PREPARING" ? "The kitchen is preparing your meal" : "Your delivery is on the way"} · ETA {eta} min</small>}{completed && <small>Completed</small>}</div>
      </div>;
    })}</div>}
    {status !== "DELIVERED" && status !== "CANCELLED" && <button className="tracker-cancel" disabled={!(["PLACED", "ACCEPTED"].includes(status)) || busy} onClick={onCancel}>Cancel order</button>}
  </section>;
}

export default function Home() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [panel, setPanel] = useState<"login" | "signup" | "profile" | "cart" | "chat" | null>(null);
  const [city, setCity] = useState("Bengaluru");
  const [filters, setFilters] = useState({ cuisine: "", diet: "", max_price: "", min_rating: "", max_eta: "", query: "" });
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selected, setSelected] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<Dish[]>([]);
  const [cart, setCart] = useState<Cart>(empty);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [second, setSecond] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [placedOrder, setPlacedOrder] = useState<Confirmation | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [fromChat, setFromChat] = useState(false);
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [ordersVersion, setOrdersVersion] = useState(0);
  const [groupOrder, setGroupOrder] = useState<GroupOrder | null>(null);
  const [activeGroup, setActiveGroup] = useState<GroupOrder | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupNotice, setGroupNotice] = useState("");
  const [groupStartedHere, setGroupStartedHere] = useState(false);
  const [orderView, setOrderView] = useState<"celebration" | "tracking" | null>(null);
  const cartSignature = useRef("");

  const run = async (fn: () => Promise<void>) => {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const loadProfile = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      setAuthUserId(null);
      setProfile(null);
      return;
    }
    setAuthUserId(session.user.id);
    const p = await api<Profile>("/api/profile");
    setProfile(p);
    setCity(p.city);
  }, []);

  useEffect(() => {
    const signature = JSON.stringify(cart);
    if (cartSignature.current && signature !== cartSignature.current) setConfirmation(null);
    cartSignature.current = signature;
  }, [cart]);

  useEffect(() => {
    loadProfile().catch(() => {
      setProfile(null);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session) {
        setAuthUserId(null);
        setProfile(null);
      } else {
        setAuthUserId(session.user.id);
        if (event === "TOKEN_REFRESHED") {
          loadProfile().catch(() => {});
        }
      }
    });
    return () => subscription.unsubscribe();
  }, [loadProfile]);

  const logout = () => {
    void supabase.auth.signOut();
    setWorkspaceVersion((v) => v + 1);
    setProfile(null);
    setCart(empty);
    setOrderId("");
    setPlacedOrder(null);
    setStatus("");
    setConfirmation(null);
    setLines([]);
    setActiveGroup(null);
    setGroupOrder(null);
    setGroupStartedHere(false);
    setGroupModalOpen(false);
    setOrderView(null);
    setPanel(null);
  };

  const discover = async () => {
    const params = new URLSearchParams({ city });
    Object.entries(filters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    setRestaurants(await api<Restaurant[]>("/api/restaurants?" + params));
    setSelected(null);
  };

  useEffect(() => {
    if (profile) {
      api<Cart>("/api/cart").then(setCart).catch(() => {});
    }
  }, [profile]);

  useEffect(() => {
    if (!authUserId) { setOrders([]); return; }
    api<OrderSummary[]>("/api/orders").then(setOrders).catch(() => {});
  }, [authUserId, ordersVersion]);

  const refreshActiveGroup = useCallback(async () => {
    if (!authUserId) { setActiveGroup(null); return; }
    try {
      const result = await api<{ active: GroupOrder | null } | GroupOrder | null>("/api/group-orders/active");
      const group = result && "active" in result ? result.active : result;
      setActiveGroup(group);
    } catch { setActiveGroup(null); }
  }, [authUserId]);

  useEffect(() => {
    void refreshActiveGroup();
  }, [refreshActiveGroup]);

  useEffect(() => {
    if (!(panel === "cart" || groupModalOpen) || !activeGroup?.code) return;
    const refresh = async () => {
      try {
        const current = await api<GroupOrder>("/api/group-orders/" + activeGroup.code);
        setActiveGroup(current);
        if (groupModalOpen) setGroupOrder(current);
      } catch { setActiveGroup(null); setGroupOrder(null); }
    };
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [panel, groupModalOpen, activeGroup?.code]);

  const startGroupOrder = () => run(async () => {
    if (activeGroup?.status === "OPEN") { setGroupOrder(activeGroup); setGroupStartedHere(true); setGroupModalOpen(true); return; }
    const created = await api<GroupOrder>("/api/group-orders", "POST", {});
    setGroupOrder(created);
    setActiveGroup(created);
    setGroupStartedHere(true);
    setGroupModalOpen(true);
  });
  const activeGroupPeople = Object.entries((activeGroup?.items || []).reduce<Record<string, GroupOrder["items"]>>((groups, item) => {
    const person = item.added_by_name || "Guest";
    groups[person] = [...(groups[person] || []), item];
    return groups;
  }, {}));

  useEffect(() => {
    if (!orderId) return;
    const controller = new AbortController();
    void (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = {};
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      const response = await fetch(API + "/api/orders/" + orderId + "/stream", {
        headers, signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error("Order updates unavailable");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const data = frame.split("\n").find(line => line.startsWith("data: "))?.slice(6);
          if (!data) continue;
          const event = JSON.parse(data) as { order_id: string; status: string; eta_mins: number; updated_at: string };
          setStatus(event.status);
          const message = `Order #${event.order_id} is now ${event.status.replaceAll("_", " ")}${event.eta_mins ? ` · ETA ${event.eta_mins} min` : ""}`;
          setLines(old => old.some(line => line.role === "assistant" && line.content === message)
            ? old : [...old, { role: "assistant", content: message }]);
          if (event.status === "DELIVERED" || event.status === "CANCELLED") {
            controller.abort();
            break;
          }
        }
      }
    })().catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Order updates unavailable");
    });
    return () => controller.abort();
  }, [orderId]);

  const openMenu = (r: Restaurant) =>
    run(async () => {
      const data = await api<{ dishes: Dish[] }>("/api/restaurants/" + r.id + "/menu");
      setSelected(r);
      setMenu(data.dishes);
    });

  const add = (id: string) =>
    run(async () => setCart(await api<Cart>("/api/cart/items", "POST", { dish_id: id, quantity: 1 })));

  const prepare = () =>
    run(async () => {
      setConfirmation(await api<Confirmation>("/api/orders/prepare", "POST"));
      setSecond(false);
    });

  const confirm = () => {
    if (!confirmation) return;
    if (confirmation.requires_high_value_confirm && !second) {
      setSecond(true);
      return;
    }
    run(async () => {
      const confirmedFromChat = panel === "chat";
      const o = await api<{ order_id: string }>("/api/orders/confirm", "POST", {
        confirmation_id: confirmation.confirmation_id,
        high_value_confirmed: second,
      });
      setPlacedOrder(confirmation);
      setOrderView("celebration");
      setOrderId(o.order_id);
      setOrdersVersion(v => v + 1);
      setStatus("PLACED");
      setConfirmation(null);
      setCart(empty);
      if (!confirmedFromChat) setPanel("cart");
    });
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || busy) return;
    const message = input.trim();
    setInput("");
    const history = lines.map(({ role, content }) => ({ role, content }));
    setLines((old) => [...old, { role: "user", content: message }]);
    run(async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      let completed = false;
      try {
        const response = await fetch(API + "/api/chat/stream", {
          method: "POST", headers, body: JSON.stringify({ message, history }),
        });
        if (!response.ok || !response.body) throw new Error("Streaming unavailable");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamedText = "";
        const ensureAssistant = () => setLines(old =>
          old.at(-1)?.role === "assistant" ? old : [...old, { role: "assistant", content: "", trace: [] }]);
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() || "";
          for (const frame of frames) {
            const raw = frame.split("\n").find(line => line.startsWith("data: "))?.slice(6);
            if (!raw) continue;
            const event = JSON.parse(raw);
            if (event.type === "tool_start") {
              ensureAssistant();
              setLines(old => old.map((line, i) => i === old.length - 1
                ? { ...line, trace: [...(line.trace || []), { tool: event.tool, ok: false, running: true }] } : line));
            } else if (event.type === "tool_end") {
              setLines(old => old.map((line, i) => i === old.length - 1
                ? { ...line, trace: (line.trace || []).map((t, j) => j === (line.trace?.length || 1) - 1
                    ? { ...t, ok: event.ok, running: false } : t) } : line));
            } else if (event.type === "token") {
              ensureAssistant();
              streamedText += event.text;
              setLines(old => old.map((line, i) => i === old.length - 1 ? { ...line, content: streamedText } : line));
            } else if (event.type === "done") {
              completed = true;
              const replyText = extractReplyText(event.reply);
              setLines(old => old.map((line, i) => i === old.length - 1
                ? { ...line, content: replyText, trace: event.tool_trace } : line));
              cartSignature.current = JSON.stringify(event.cart);
              setCart(event.cart);
              const pending = responseConfirmation(event, confirmation, replyText);
              setConfirmation(pending);
              if (pending) setSecond(false);
            } else if (event.type === "error") throw new Error(event.message || "Stream failed");
          }
        }
        if (!completed) throw new Error("Stream ended before completion");
      } catch {
        const data = await api<{ reply: unknown; tool_trace: ChatLine["trace"]; cart: Cart; pending_confirmation?: Confirmation | null; confirmation?: Confirmation | null; preview?: Confirmation | null; checkout?: Confirmation | null }>(
          "/api/chat", "POST", { message, history });
        const replyText = extractReplyText(data.reply);
        setLines(old => [...old.filter((line, i) => !(i === old.length - 1 && line.role === "assistant")),
          { role: "assistant", content: replyText, trace: data.tool_trace }]);
        cartSignature.current = JSON.stringify(data.cart);
        setCart(data.cart);
        const pending = responseConfirmation(data, confirmation, replyText);
        setConfirmation(pending);
        if (pending) setSecond(false);
      }
    });
  };

  const submitAccount = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    run(async () => {
      if (panel === "profile") {
        const allergensList = String(values.allergens || "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        const budget = Number(values.default_budget);

        const updated = await api<Profile>("/api/profile", "PUT", {
          name: String(values.name || "").trim(),
          address: String(values.address || "").trim(),
          city: String(values.city || city).trim(),
          diet: String(values.diet || "veg"),
          allergens: allergensList,
          default_budget: budget,
        });

        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          await supabase.from("profiles").upsert({
            id: user.id,
            full_name: updated.name,
            address: updated.address ?? "",
            city: updated.city,
            diet: updated.diet,
            allergens: updated.allergens,
            default_budget: updated.default_budget,
            updated_at: new Date().toISOString(),
          });
        }

        setProfile(updated);
        setCity(updated.city);
      } else if (panel === "signup") {
        const email = String(values.email || "").trim().toLowerCase();
        const password = String(values.password || "");
        const fullName = String(values.name || "").trim();
        const address = String(values.address || "").trim();
        const selectedCity = String(values.city || city).trim();

        const { data, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: fullName,
              address,
              city: selectedCity,
              diet: "veg",
              allergens: [],
              default_budget: 500,
            },
          },
        });
        if (authError) throw new Error(authError.message);
        if (!data.session || !data.user) {
          throw new Error("Signup succeeded without an active session. Ensure 'Confirm email' is disabled in Supabase.");
        }

        await supabase.from("profiles").upsert({
          id: data.user.id,
          full_name: fullName,
          address,
          city: selectedCity,
          diet: "veg",
          allergens: [],
          default_budget: 500,
        });

        await loadProfile();
      } else if (panel === "login") {
        const email = String(values.email || "").trim().toLowerCase();
        const password = String(values.password || "");

        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw new Error(authError.message);
        await loadProfile();
      }
      setPanel(null);
    });
  };

  const openGenie = () => {
    if (!profile) {
      setError("Please sign up or login to your account");
      document.getElementById("discovery")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    setPanel("chat");
  };

  return (
    <div className="shell">
      <div className="woodland">
      <header className="top">
        <div className="brand">
          <span className="mark">T</span>
          <div>
            Twiggy Genie<small>Food discovery studio</small>
          </div>
        </div>
        <nav>
          {!profile && <button onClick={() => setPanel("login")}>Profile</button>}
          <button className="genie-link" onClick={openGenie}>✦ Ask Genie</button>
          {profile ? (
            <>
              <button onClick={() => setPanel("profile")}>{profile.name || "Profile"}</button>
              <button onClick={logout}>Logout</button>
            </>
          ) : (
            <>
              <button className="dark" onClick={() => setPanel("login")}>Sign in</button>
            </>
          )}
          <button onClick={() => setPanel("cart")}>
            Cart ({cart.items.reduce((n, i) => n + i.quantity, 0)})
          </button>
        </nav>
      </header>
      <section className="hero">
        <div className="edge left"><FoodArt variant={0}/></div>
        <div className="edge right"><FoodArt variant={1}/></div>
        <h1>Order fresh Indian food.<br/>Discover top kitchens.</h1>
        <form className="hero-search" onSubmit={e => {
          e.preventDefault(); run(async () => { await discover(); document.getElementById("discovery")?.scrollIntoView({ behavior: "smooth" }); });
        }}>
          <label className="location-pill"><span aria-hidden="true">●</span>
            <select aria-label="City" value={city} onChange={e => setCity(e.target.value)}>{cities.map(c => <option key={c}>{c}</option>)}</select>
          </label>
          <label className="search-pill"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
            <input aria-label="Search restaurants or dishes" placeholder="Search for restaurant, dish, or cuisine..." value={filters.query} onChange={e => setFilters({...filters, query: e.target.value})}/>
            <button className="orange" disabled={busy}>Search</button>
          </label>
        </form>
        <div className="feature-cards">
          {[
            ["ORDER FOOD", "FROM NEARBY KITCHENS"],
            ["ASK GENIE AI", "YOUR PERSONAL FOOD CONCIERGE"],
            ["MY DIET & BUDGET", "VEG · JAIN · ALLERGEN SAFE"]
          ].map(([title, subtitle], i) => <button className="feature" key={title} onClick={() => {
            if (i === 0) { run(discover); document.getElementById("discovery")?.scrollIntoView({behavior: "smooth"}); }
            else if (i === 1) { openGenie(); }
            else setPanel(profile ? "profile" : "login");
          }}><strong>{title}</strong><small>{subtitle}</small><span className="arrow">→</span><div className="feature-art"><FoodArt variant={i + 2}/></div></button>)}
        </div>
      </section>
      </div>
      <main>
        {error && (
          <div className="error" role="alert">
            {error}
            <button onClick={() => setError("")}>×</button>
          </div>
        )}
        <section className="section" id="discovery">
          <div className="section-title">
            <div>
              <span className="eyebrow">EXPLORE</span>
              <h2>Restaurant discovery</h2>
            </div>
          </div>
          <form
            className="filters"
            onSubmit={(e) => {
              e.preventDefault();
              run(discover);
            }}
          >
            <label>
              City
              <select value={city} onChange={(e) => setCity(e.target.value)}>
                {cities.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            {(["cuisine", "diet", "max_price", "min_rating", "max_eta", "query"] as const).map((k) => (
              <label key={k}>
                {({ cuisine: "Cuisine", diet: "Diet", max_price: "Max price ₹", min_rating: "Min rating", max_eta: "ETA mins", query: "Search" })[k]}
                {k === "diet" ? (
                  <select value={filters[k]} onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}>
                    <option value="">Any</option>
                    {diets.map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={["max_price", "min_rating", "max_eta"].includes(k) ? "number" : "text"}
                    step="any"
                    min="0"
                    placeholder="Any"
                    value={filters[k]}
                    onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}
                  />
                )}
              </label>
            ))}
            <button className="orange" disabled={busy}>
              Explore
            </button>
          </form>
          {selected ? (
            <>
              <button onClick={() => setSelected(null)}>← Restaurants</button>
              <h2>{selected.name} · Menu</h2>
              <div className="grid">
                {menu.map((d) => (
                  <article className="card" key={d.id}>
                    <span className="badge">{d.jain_friendly ? "Jain friendly" : d.veg_type}</span>
                    <h3>{d.name}</h3>
                    <p>
                      Spice {d.spice_level}/5 · {d.prep_minutes} min prep
                    </p>
                    <p>Allergens: {d.allergens.join(", ") || "None listed"}</p>
                    <div className="row">
                      <strong>₹{d.price}</strong>
                      <button className="orange" disabled={busy || !selected.is_open} onClick={() => add(d.id)}>
                        Add to cart
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            <div className="grid">
              {restaurants.map((r) => (
                  <article className="card restaurant-card" key={r.id}>
                    <RestaurantCover restaurant={r} fallbackVariant={Number(r.id.replace(/\D/g, "")) % 4}/>
                  <h3>{r.name}</h3>
                  <p>
                    {r.cuisine} · {r.city}
                  </p>
                  <p>
                      <span className="rating">★ {r.rating}</span> · {r.distance_km} km · Price band {r.price_band}
                  </p>
                  <button onClick={() => openMenu(r)}>View menu →</button>
                </article>
              ))}
            </div>
          )}
          {!restaurants.length && !selected && <p className="muted">Choose your filters and explore restaurants in your city.</p>}
        </section>
      </main>
      <ChatWorkspace key={workspaceVersion} open={panel === "chat"} profile={profile} userId={authUserId} count={cart.items.reduce((n, i) => n + i.quantity, 0)}
        placedOrder={orderId && panel === "chat" ? { orderId, eta: placedOrder?.delivery_eta_mins ?? 25 } : null}
        orders={orders}
        lines={lines} setLines={setLines} input={input} setInput={setInput} busy={busy} error={error}
        confirmation={confirmation} second={second} onSend={send} onConfirm={confirm}
        onDismiss={() => setConfirmation(null)} onBack={() => { setPanel(null); setFromChat(false); }}
        onCart={() => { setFromChat(true); setPanel("cart"); }}
        onProfile={() => { setFromChat(true); setPanel(profile ? "profile" : "login"); }}
        onHistory={() => setOrdersVersion(v => v + 1)}
        onTrack={id => { const tracked = orders.find(order => order.id === id); setOrderId(id); setStatus(tracked?.status || "PLACED"); setPlacedOrder(null); setOrderView("tracking"); setFromChat(true); setPanel("cart"); }}
        onTrackPlaced={() => { setOrderView("tracking"); setFromChat(true); setPanel("cart"); }}
        onReorder={async items => {
          let latest = cart;
          for (const item of items) if (item.dish_id) {
            latest = await api<Cart>("/api/cart/items", "POST", { dish_id: item.dish_id, quantity: item.quantity });
          }
          setCart(latest); setFromChat(true); setPanel("cart");
        }}/>
      {panel && panel !== "chat" && (
        <div className="overlay" onClick={() => setPanel(null)}>
          {(panel === "login" || panel === "signup" || panel === "profile") ? (
            <AccountDrawer key={panel} mode={panel} profile={profile} city={city} cities={cities}
              busy={busy} error={error} onClose={() => { setPanel(fromChat ? "chat" : null); setFromChat(false); }} onMode={m => { setError(""); setPanel(m); }}
              onSubmit={submitAccount} onSignOut={logout}/>
          ) : <aside className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="cart-drawer-header">
              <button className="cart-back" onClick={() => { setPanel(fromChat ? "chat" : null); setFromChat(false); }}>←</button>
              <h2>{panel === "cart" ? `Cart (${cart.items.reduce((n, item) => n + item.quantity, 0)})` : "Twiggy Genie"}</h2>
              {panel === "cart" && cart.items.length > 0 && <button className="icon-button" aria-label="Clear cart" title="Clear cart" onClick={() => run(async () => { await api("/api/cart", "DELETE"); setCart(empty); setConfirmation(null); })}><TrashIcon /></button>}
              <button className="cart-close" aria-label="Close cart" onClick={() => { setPanel(fromChat ? "chat" : null); setFromChat(false); }}>×</button>
            </div>
            {panel === "cart" && (
              <>
                {orderId && orderView ? (orderView === "celebration" ? <OrderPlacedCard eta={placedOrder?.delivery_eta_mins ?? 25} onTrack={() => setOrderView("tracking")} /> : <OrderTracker orderId={orderId} status={status} eta={placedOrder?.delivery_eta_mins ?? 25} busy={busy} onBack={() => setOrderView("celebration")} onCancel={() => run(async () => { await api("/api/orders/" + orderId + "/cancel", "POST"); setStatus("CANCELLED"); setOrdersVersion(v => v + 1); })} />) : <div className="stack cart-content">
                  {cart.items.length ? cart.items.map((i, index) => (
                    <article className="cart-item-card" key={i.id}>
                      <div className="cart-thumb"><FoodArt variant={index + i.name.length} /></div>
                      <div className="cart-item-copy"><strong>{i.name}</strong><span className="cart-item-meta"><i className={`diet-dot ${i.veg_type === "nonveg" ? "meat-dot" : "veg-dot"}`} /> Dish · ₹{i.unit_price}</span><strong className="cart-line-price">₹{i.line_total}</strong></div>
                      <div className="cart-item-actions"><div className="quantity-stepper"><button aria-label={`Decrease ${i.name}`} disabled={busy || i.quantity <= 1} onClick={() => run(async () => setCart(await api<Cart>("/api/cart/items/" + i.id, "PATCH", { quantity: i.quantity - 1 })))}>−</button><span>{i.quantity}</span><button aria-label={`Increase ${i.name}`} disabled={busy} onClick={() => run(async () => setCart(await api<Cart>("/api/cart/items/" + i.id, "PATCH", { quantity: i.quantity + 1 })))}>+</button></div><button className="item-trash" aria-label={`Remove ${i.name}`} onClick={() => run(async () => setCart(await api<Cart>("/api/cart/items/" + i.id, "PATCH", { quantity: 0 })))}><TrashIcon /></button></div>
                    </article>
                  )) : <div className="cart-empty"><div className="empty-plate">✦</div><strong>Your cart is waiting</strong><p>Add something delicious from a nearby kitchen.</p></div>}
                  {cart.items.length > 0 && <section className="bill-card"><h3>Bill details</h3><div className="bill-row"><span>Subtotal</span><span>₹{cart.subtotal}</span></div><div className="bill-row"><span>Delivery Fee</span><span>₹{cart.delivery_fee}</span></div><div className="bill-row"><span>Tax (5%)</span><span>₹{cart.tax}</span></div><div className="bill-total"><strong>Total</strong><strong>₹{cart.total}</strong></div><span className="eta-pill">Estimated delivery · {cart.delivery_eta_mins} min</span></section>}
                  <button className="group-order-compact" disabled={!cart.items.length || busy} onClick={startGroupOrder}><span>♧</span> Group order with friends <b>→</b></button>
                  {!cart.items.length && <p className="field-help">Add an item before starting a group order.</p>}
                  {activeGroup?.status === "OPEN" && (groupStartedHere || activeGroup.items.length > 0) && <section className="live-group-panel">
                    <div className="row"><h3>Live Group Basket</h3><span className="history-status">Live</span></div>
                    <p className="muted">{activeGroup.restaurant_name}</p>
                    {activeGroupPeople.map(([person, items]) => <div className="participant" key={person}>
                      <h3>{person}</h3>
                      {items.map((item, index) => <div className="review-row" key={item.id || index}>
                        <span>{item.name || item.dish_name} × {item.quantity}</span>
                        <span>₹{item.line_total ?? (item.unit_price ?? item.price ?? 0) * item.quantity}
                          <button className="remove-group-item" aria-label={"Remove " + (item.name || item.dish_name)}
                            onClick={() => run(async () => {
                              const itemId = item.id || item.item_id;
                              if (!itemId) return;
                              const updated = await api<GroupOrder>(`/api/group-orders/${activeGroup.code}/host-items/${itemId}`, "DELETE");
                              setActiveGroup(updated); setGroupOrder(updated);
                            })}>×</button>
                        </span>
                      </div>)}
                    </div>)}
                    <div className="review-row"><strong>Group total</strong><strong>₹{activeGroup.total}</strong></div>
                    {groupNotice && <p className="group-success">{groupNotice}</p>}
                    <div className="row"><button onClick={() => { setGroupOrder(activeGroup); setGroupModalOpen(true); }}>Share link</button>
                      <button className="orange" onClick={() => run(async () => {
                        const result = await api<{ cart: Cart; skipped: { name: string; reason: string }[] }>(
                          `/api/group-orders/${activeGroup.code}/sync-to-cart`, "POST");
                        setCart(result.cart);
                        setGroupNotice(result.skipped.length
                          ? `Skipped: ${result.skipped.map(item => item.name + " — " + item.reason).join(", ")}`
                          : "Group items synced. Review your cart when ready.");
                      })}>Sync group items to cart</button></div>
                  </section>}
                  <button className="orange cart-place-order" disabled={!cart.items.length || busy} onClick={prepare}>{busy ? "Preparing…" : "Place Order →"}</button>
                </div>}
                {orderId && !orderView && (
                 <section>
                    <h3>Order tracker</h3>
                    {placedOrder && (
                      <p className="muted">
                        {placedOrder.items.map((i) => `${i.name} × ${i.quantity}`).join(", ")} · Total ₹{placedOrder.total_amount}
                      </p>
                    )}
                    {["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].map((s) => (
                      <div className={s === status ? "active" : "muted"} key={s}>
                        {s.replaceAll("_", " ")}
                      </div>
                    ))}
                    {status === "CANCELLED" && <p>Cancelled</p>}
                    <button
                      disabled={!["PLACED", "ACCEPTED"].includes(status)}
                      onClick={() =>
                        run(async () => {
                          await api("/api/orders/" + orderId + "/cancel", "POST");
                          setStatus("CANCELLED");
                          setOrdersVersion(v => v + 1);
                        })
                      }
                    >
                      Cancel order
                    </button>
                  </section>
                )}
              </>
            )}
            {error && <p className="error">{error}</p>}
          </aside>}
        </div>
      )}
      {confirmation && panel !== "chat" && (
        <div className="overlay modal" onClick={() => setConfirmation(null)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <h2>{second ? "Confirm high-value order" : "Review your order"}</h2>
            {confirmation.items.map((i, n) => (
              <p key={n}>
                {i.name} × {i.quantity}
              </p>
            ))}
            <p>
              Subtotal ₹{confirmation.subtotal} · Delivery ₹{confirmation.delivery_fee} · Tax ₹{confirmation.tax}
            </p>
            <strong>
              Total ₹{confirmation.total_amount} · {confirmation.delivery_eta_mins} min
            </strong>
            {confirmation.over_budget && <p className="review-warning">₹{confirmation.over_budget_by} over your ₹{confirmation.budget_amount} budget. You approved keeping all items.</p>}
            {second && <p>This order exceeds ₹2,000. Confirm again to place it.</p>}
            <div className="row">
              <button onClick={() => setConfirmation(null)}>Cancel</button>
              <button className="orange" disabled={busy} onClick={confirm}>
                {second ? "Confirm and place" : "Confirm order"}
              </button>
            </div>
          </div>
        </div>
      )}
      {groupModalOpen && groupOrder && <GroupOrderModal order={groupOrder} onClose={() => setGroupModalOpen(false)}
        onDelete={async () => { await api("/api/group-orders/" + groupOrder.code, "DELETE"); setGroupOrder(null); setActiveGroup(null); setGroupModalOpen(false); }}
        onSync={async () => {
          const result = await api<{ cart: Cart; skipped: { dish_id: string; name: string; reason: string }[] }>(
            "/api/group-orders/" + groupOrder.code + "/sync-to-cart", "POST");
          setCart(result.cart);
          setActiveGroup(groupOrder);
          if (result.skipped.length) setError(`Skipped ${result.skipped.length} item(s): ${result.skipped.map(i => i.name + " — " + i.reason).join(", ")}`);
          setPanel("cart");
        }}/>}
    </div>
  );
}