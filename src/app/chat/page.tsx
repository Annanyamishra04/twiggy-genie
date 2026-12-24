"use client";
import { useEffect, useState } from "react";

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
        <h1>Genie</h1>
        {!msgs.length && !busy && <p className="muted">Try “Under 500 mein dinner suggest karo” or “No peanuts please”.</p>}
        <div className="stack" aria-live="polite">
          {msgs.filter((m) => m.content).map((m, i) => <p key={i} className={`bubble ${m.role}`}>{m.content}</p>)}
        </div>
        {busy && <p className="muted" role="status">{status || "Working…"}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) void send({ message: text.trim() }); }}>
          <input aria-label="Message" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="Kya khaoge?" />
          <button disabled={busy}>Send</button>
        </form>
      </section>
      <aside className="card stack" aria-label="Cart">
        <strong>{preview ? "Order preview" : "Your cart"}</strong>
        {!shown?.items.length ? <span className="muted">Empty</span> : <>
          <span>{shown.restaurant?.name}</span>
          {shown.items.map((l) => <div key={l.dish_id} className="line"><span>{l.quantity} × {l.name} <small className="muted">₹{l.unit_price} each</small></span><span>₹{l.line_total}</span></div>)}
          <div className="line"><strong>Subtotal</strong><strong>₹{shown.total}</strong></div>
          {shown.eta_minutes !== null && <span className="muted">About {shown.eta_minutes} minutes</span>}
          {cart?.issues?.map((i) => <span key={i.message} className="error">{i.message}</span>)}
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
