// Small server for the car health app.
//  POST /diagnose   codes + trends in, plain-English diagnosis out (calls Claude)
//  POST /history    save one scan or drive summary
//  GET  /history    list saved summaries (so the history survives a phone change)
// Every request must carry "Authorization: Bearer <APP_TOKEN>".

import Anthropic from '@anthropic-ai/sdk';

const SYSTEM = `You help an older man who knows cars well understand what his 2017 Nissan Maxima (3.5L VQ35DE V6, CVT) is telling him.
You get OBD-II data from the car: trouble codes, the freeze frame, and trends compared with this car's own normal range.
Write short, plain sentences. Use real part names. No jargon he would not know from working on cars himself.
Rank likely causes from cheapest and most likely to least likely, with Nissan-specific known issues where they apply.
Say clearly whether it is safe to drive. Never invent data that is not in the input. If the data is not enough, say what to check.
The car is in Ontario, Canada: use km and °C.
Each code may list alreadyTriedNoHelp: fixes he already tried that did not clear it. Treat those as ruled out and move to the next most likely cause.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'causes', 'steps', 'answer'],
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
    answer: { type: ['string', 'null'], description: 'Answer to his question, or null if he asked none.' },
  },
};

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...cors } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const auth = req.headers.get('authorization') || '';
    if (!env.APP_TOKEN || auth !== 'Bearer ' + env.APP_TOKEN) return json({ error: 'Wrong app password' }, 401);
    const url = new URL(req.url);

    if (url.pathname === '/diagnose' && req.method === 'POST') {
      const { context, question } = await req.json();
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
            content: `Car data:\n${JSON.stringify(context, null, 1)}\n\n${question ? 'His question: ' + question : 'He did not ask a question. Set answer to null.'}`,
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
        const page = await env.HISTORY.list({ cursor });
        for (const k of page.keys) out.push(JSON.parse(await env.HISTORY.get(k.name)));
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return json(out);
    }

    return json({ error: 'Not found' }, 404);
  },
};
