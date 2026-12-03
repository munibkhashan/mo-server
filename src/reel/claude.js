// التحليل النهائي عبر Claude (اختياري). لو المفتاح غير موجود، Gemini يكمل لحاله.

const DEFAULT_MODEL = 'claude-sonnet-5-5';

export function hasClaude() {
  return !!process.env.ANTHROPIC_API_KEY;
}

export async function analyze(system, user) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: process.env.CLAUDE_MODEL || DEFAULT_MODEL,
      max_tokens: 2500,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Claude ${res.status}: ${json.error?.message || ''}`.slice(0, 300));
    err.code = 'CLAUDE_FAILED';
    throw err;
  }
  return (json.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
}
