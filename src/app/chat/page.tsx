"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type Line = { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number };
type Cart = { restaurant: { name: string } | null; items: Line[]; total: number; eta_minutes: number | null; issues?: { message: string }[] };
type Preview = Cart & { confirmation_id: string; address: { line: string }; requires_second_approval: boolean };
type Msg = { role: string; content: string };
const LABEL: Record<string, string> = { search_restaurants: "Searching restaurants", get_menu: "Fetching menu", add_to_cart: "Updating cart", view_cart: "Checking cart", set_cart_quantity: "Changing quantity", preview_order: "Preparing preview", place_order: "Order approval", track_order: "Tracking order", cancel_order: "Cancelling order" };

export default function Chat() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(true);
  const [second, setSecond] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);

  async function change(dishId: string, quantity: number) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/cart/items/${dishId}`, quantity ? { method: "PATCH", body: JSON.stringify({ quantity }) } : { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error.message);
      setCart(data);
      setPreview(null);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  useEffect(() => {
    fetch("/api/chat").then(async (r) => {
      const d = await r.json();
      if (!r.ok) return setError(d.error.message);
      setMsgs(d.messages);
      setCart(d.cart);
    }).catch(() => setError("Could not load the conversation.")).finally(() => setBusy(false));
  }, []);

  async function send(body: { message?: string; confirmation_id?: string; accept?: boolean; second?: boolean }) {
    setBusy(true);
    setError("");
    setSteps([]);
    if (body.message) { setMsgs((m) => [...m, { role: "user", content: body.message! }, { role: "assistant", content: "" }]); setPreview(null); setText(""); }
    try {
      const res = await fetch("/api/chat", { method: "POST", body: JSON.stringify(body) });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message ?? "The request failed. Try again.");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        const lines = (buffer + chunk.value).split("\n");
        buffer = lines.pop()!;
        for (const e of lines.map((l) => JSON.parse(l))) {
          if (e.type === "text") setMsgs((m) => [...m.slice(0, -1), { role: "assistant", content: m[m.length - 1]!.content + e.delta }]);
          if (e.type === "tool") setStatus(`${LABEL[e.name] ?? e.name}${e.status === "running" ? "…" : e.status === "failed" ? ": not possible" : ": done"}`);
          if (e.type === "tool" && e.status !== "running") setSteps((s) => [...s, `${e.status === "failed" ? "✕" : "✓"} ${LABEL[e.name] ?? e.name}`]);
          if (e.type === "cart") { setCart(e.data); setPreview(null); }
          if (e.type === "preview") { setPreview(e.data); setSecond(false); }
          if (e.type === "order") { setPreview(null); setMsgs((m) => [...m, { role: "assistant", content: `Order placed: ₹${e.data.total}, about ${e.data.eta_minutes} minutes. Order ID ${e.data.order_id}` }]); }
          if (e.type === "notice") setMsgs((m) => [...m, { role: "assistant", content: e.message }]);
          if (e.type === "error") { setError(e.message); if (body.confirmation_id) { if (e.retry) setSecond(true); else setPreview(null); } }
        }
      }
    } catch (err) {
      setError((err as Error).message);
    }
    // The server is the source of truth for the cart, also after a failure.
    await fetch("/api/cart").then(async (r) => r.ok && setCart(await r.json())).catch(() => {});
    setStatus("");
    setBusy(false);
  }

  const shown = preview ?? cart;
  return (
    <div className="chat">
      <section className="stack">
        <h2>Ask Genie</h2>
        {!msgs.length && !busy && (
          <div className="card stack">
            <h3>What are you in the mood for?</h3>
            <p className="muted">Pick a suggestion or type your own request.</p>
            <div className="chips">
              {["Suggest dinner under ₹500", "Show vegetarian biryani, no peanuts", "Track my order"].map((q) => (
                <button key={q} type="button" className="chip" onClick={() => { setText(q); input.current?.focus(); }}>{q}</button>
              ))}
            </div>
          </div>
        )}
        <div className="stack" aria-live="polite">
          {msgs.filter((m) => m.content).map((m, i) => <p key={i} className={`bubble ${m.role}`}>{m.content}</p>)}
        </div>
        {steps.length > 0 && <div className="row">{steps.map((s, i) => <span key={i} className="chip">{s}</span>)}</div>}
        {busy && <p className="muted dots" role="status">{status || "Working"}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) void send({ message: text.trim() }); }}>
          <input ref={input} aria-label="Message" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="What would you like to eat?" />
          <button disabled={busy || !text.trim()}>Send</button>
        </form>
      </section>
      <aside className="card stack cart" aria-label="Cart">
        <strong>{preview ? "Order preview" : "Your cart"}</strong>
        {!shown?.items.length ? (
          <div className="empty">
            <span className="empty-icon" aria-hidden>🛒</span>
            <h3>Your cart is empty</h3>
            <p className="muted">Ask Genie for a meal, or pick dishes yourself.</p>
            <Link className="button" href="/restaurants">Browse restaurants</Link>
          </div>
        ) : <>
          <span>{shown.restaurant?.name}</span>
          {shown.items.map((l) => (
            <div key={l.dish_id} className="stack">
              <div className="line"><span>{l.name}</span><strong>₹{l.line_total}</strong></div>
              <div className="row">
                <button className="secondary qty" aria-label={`Remove one ${l.name}`} disabled={busy} onClick={() => change(l.dish_id, l.quantity - 1)}>−</button>
                <span>{l.quantity}</span>
                <button className="secondary qty" aria-label={`Add one ${l.name}`} disabled={busy || l.quantity >= 20} onClick={() => change(l.dish_id, l.quantity + 1)}>+</button>
                <small className="muted">₹{l.unit_price} each</small>
              </div>
            </div>
          ))}
          <div className="line"><strong>Subtotal</strong><strong>₹{shown.total}</strong></div>
          {shown.eta_minutes !== null && <span className="muted">About {shown.eta_minutes} minutes</span>}
          {cart?.issues?.map((i) => <span key={i.message} className="error">{i.message}</span>)}
          {!preview && <button disabled={busy} onClick={() => send({ message: "Preview my order" })}>Review order</button>}
        </>}
        {preview && <>
          <span>Deliver to {preview.address.line}</span>
          {preview.requires_second_approval && <span className="notice">Above ₹2,000: you will be asked twice.</span>}
          <div className="row">
            <button disabled={busy} onClick={() => send({ confirmation_id: preview.confirmation_id, accept: true, second })}>{second ? `Confirm again: ₹${preview.total}` : "Confirm order"}</button>
            <button className="secondary" disabled={busy} onClick={() => { void send({ confirmation_id: preview.confirmation_id, accept: false }); setPreview(null); }}>Don’t order</button>
          </div>
        </>}
      </aside>
    </div>
  );
}
