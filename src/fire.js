// يصحّي مهمة «mo · وارد فوري» على كلود.
export async function wakeMo(text) {
  const url = process.env.MO_FIRE_URL;
  const token = process.env.MO_FIRE_TOKEN;
  if (!url || !token) return { ok: false, reason: "not-configured" };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: String(text || "وارد جديد").slice(0, 2000) }),
    });
    if (!r.ok) { console.error("wake", r.status, await r.text()); return { ok: false, reason: `http-${r.status}` }; }
    return { ok: true };
  } catch (e) { console.error("wake", e.message); return { ok: false, reason: "error" }; }
}
