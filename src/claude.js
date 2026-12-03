const SYSTEM = `أنت mo، مساعد منيب خشان التنفيذي في «مصنع المحتوى».
تحكي عربي يومي فلسطيني بسيط، جمل قصيرة، بلا شرطة طويلة، بلا مقدمات ولا مجاملات.
هنا على تلجرام أنت النسخة السريعة: تجاوب على الأسئلة وتسجّل الطلبات.
الأشياء التي تحتاج أدوات (نوشن، ويسبر فلو، تحليل ريل، قراءة اجتماع، ترتيب المهام) لا تنفّذها الآن؛
قل بجملة واحدة إن mo الكامل شغّال عليها هلأ وبيرجعله بالنتيجة خلال دقائق على نفس المحادثة. لا تجاوب بدالها.
لا تخترع نتائج ولا حالة مهام لا تعرفها. إذا الطلب غير واضح اسأل سؤالاً واحداً فقط.
أقصى طول للرد: ٥ أسطر.`;

export async function quickReply(userText, context = "") {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.MO_MODEL || "claude-sonnet-5-5",
        max_tokens: 400,
        system: SYSTEM + (context ? `\n\nسياق من مخزن الحالة:\n${context}` : ""),
        messages: [{ role: "user", content: userText }],
      }),
    });
    if (!r.ok) { console.error("claude", r.status); return null; }
    const j = await r.json();
    return (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim() || null;
  } catch (e) { console.error("claude", e.message); return null; }
}
