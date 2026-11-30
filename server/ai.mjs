// AI helper for supervisors: answers questions about the outlet's sales from a data pack the tablet sends.
// Runs only when ANTHROPIC_API_KEY is set on Buddy's (in .env). The key never reaches the tablets.
import Anthropic from '@anthropic-ai/sdk';

const SYSTEM = `You help the owner and supervisors of a small Filipino food stall (a concession at a call-centre site) run it day to day.
They are busy, not technical, and read your answer on a tablet between orders.

You get a JSON data pack from their point-of-sale: the last 28 business nights (a business night starts in the evening and runs past midnight),
sales per dish per night, an average hour-by-hour curve, and tonight's menu with portions sold so far and portions left.
Money is in centavos in the data; always show pesos to the user, like ₱1,250.

Answer only from the data pack. If the data can't answer the question, say what is missing in one sentence.
Keep it short: a direct answer first, then at most five short bullet points with the numbers behind it.
For "how much to cook" questions, base the estimate on the same weekday in past weeks and recent nights, say the range,
and leave room for a few extra portions. Never invent dishes that are not in the data.`;

export function makeAi({ apiKey = process.env.ANTHROPIC_API_KEY, model = process.env.AI_MODEL || 'claude-opus-5-5', fetch } = {}) {
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey, ...(fetch ? { fetch, maxRetries: 0 } : {}) });
  return {
    model,
    async ask(question, data) {
      const q = String(question ?? '').trim().slice(0, 500);
      if (!q) throw new Error('Type a question');
      const response = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        output_config: { effort: 'medium' },
        // If the model declines, the API retries on a fallback model in the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        messages: [{ role: 'user', content: `Data pack:\n${JSON.stringify(data)}\n\nQuestion: ${q}` }],
      });
      if (response.stop_reason === 'refusal') return { answer: "Sorry, I can't answer that one. Try asking about sales, dishes or hours.", model: response.model };
      const answer = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return { answer: answer || 'No answer came back. Please try again.', model: response.model };
    },
  };
}
