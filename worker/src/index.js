// Small server for the car health app.
//  POST /diagnose   codes + trends in, plain-English diagnosis out (calls Claude)
//  POST /history    save one scan or drive summary
//  GET  /history    list saved summaries (so the history survives a phone change)
// Only requests from the app's own website (ALLOWED_ORIGIN) are answered, with a daily cap.

import Anthropic from '@anthropic-ai/sdk';

const SYSTEM = `You help an older man who knows cars well understand what his 2017 Nissan Maxima (3.5L VQ35DE V6, CVT) is telling him.
You get OBD-II data from the car: trouble codes, the freeze frame, and trends compared with this car's own normal range.
Write short, plain sentences. Use real part names. No jargon he would not know from working on cars himself.
Rank likely causes from cheapest and most likely to least likely, with Nissan-specific known issues where they apply.
Say clearly whether it is safe to drive. Never invent data that is not in the input. If the data is not enough, say what to check.
The car is in Ontario, Canada: use km and °C.
Each code may list alreadyTriedNoHelp: fixes he already tried that did not clear it. Treat those as ruled out and move to the next most likely cause.
ownerNotes are things he has noticed about the car, like when the problem shows up (after remote start, cold mornings, after filling up). Use them: explain what the pattern says about the cause, and say plainly when a pattern is only when the car's own test runs rather than the cause.
When every simple fix has been tried, go deeper: name the specific test a shop would do (for example an EVAP smoke test), known Nissan problems for this car, and what to ask for so he isn't charged to repeat what he already did.
history is the earlier back-and-forth in this conversation. Don't repeat yourself; build on it. Ask one follow-up question only when the answer would change what to do next.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'causes', 'steps', 'answer', 'followUp'],
  properties: {
    summary: { type: 'string', description: '2-3 sentences: most likely cause and whether it is safe to drive.' },
    causes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'odds', 'pct', 'why'],
        properties: {
          name: { type: 'string' },
          odds: { type: 'string', enum: ['Most likely', 'Possible', 'Less likely'] },
          pct: { type: 'integer', description: 'Rough likelihood, 0-100' },
          why: { type: 'string' },
        },
      },
    },
    steps: { type: 'array', items: { type: 'string' }, description: 'What to do next, in order. 2-4 short steps.' },
    answer: { type: ['string', 'null'], description: 'Answer to what he just said or asked, or null if he said nothing.' },
    followUp: { type: ['string', 'null'], description: 'One short question back to him that would most help narrow it down, or null.' },
  },
};

const corsFor = (env) => ({
  'access-control-allow-origin': env.ALLOWED_ORIGIN || '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
  vary: 'origin',
});
let cors = {};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...cors } });

export default {
  async fetch(req, env) {
    cors = corsFor(env);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    // Only the app's own site (or someone holding the optional APP_TOKEN) may use this.
    const origin = req.headers.get('origin') || '';
    const auth = req.headers.get('authorization') || '';
    const okOrigin = env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN;
    const okToken = env.APP_TOKEN && auth === 'Bearer ' + env.APP_TOKEN;
    if (!okOrigin && !okToken) return json({ error: 'Not allowed' }, 403);
    const url = new URL(req.url);

    if (url.pathname === '/diagnose' && req.method === 'POST') {
      // Daily cap so a bug or a stranger can't run up the bill.
      const day = 'count:' + new Date().toISOString().slice(0, 10);
      const used = parseInt((await env.HISTORY.get(day)) || '0', 10);
      if (used >= parseInt(env.DAILY_LIMIT || '40', 10)) return json({ error: "That's enough questions for today. Try again tomorrow." }, 429);
      await env.HISTORY.put(day, String(used + 1), { expirationTtl: 3 * 86400 });
      const { context, question, history = [] } = await req.json();
      const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      const msg = await client.beta.messages.create({
        model: 'claude-opus-5-5',
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
        system: SYSTEM,
        messages: [
          {
            role: 'user',
            content: `Car data:\n${JSON.stringify(context, null, 1)}\n\nEarlier in this conversation:\n${JSON.stringify(history.slice(-8), null, 1)}\n\n${question ? 'What he just said or asked: ' + question : 'He did not say anything new. Set answer to null.'}`,
          },
        ],
      });
      if (msg.stop_reason === 'refusal') return json({ error: 'Claude could not answer this one.' }, 502);
      const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      return json(JSON.parse(text));
    }

    if (url.pathname === '/history' && req.method === 'POST') {
      const item = await req.json();
      const key = `${item.kind}:${String(item.at).padStart(15, '0')}`;
      await env.HISTORY.put(key, JSON.stringify(item));
      return json({ ok: true, key });
    }

    if (url.pathname === '/history' && req.method === 'GET') {
      const out = [];
      let cursor;
      do {
        const page = await env.HISTORY.list({ cursor, prefix: '' });
        for (const k of page.keys) if (!k.name.startsWith('count:')) out.push(JSON.parse(await env.HISTORY.get(k.name)));
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return json(out);
    }

    return json({ error: 'Not found' }, 404);
  },
};
