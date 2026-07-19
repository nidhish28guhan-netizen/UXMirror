/* =========================================================================
   UXMirror — Optional AI Layer
   Entirely opt-in. If a visitor provides their own Anthropic API key,
   it is stored ONLY in this browser's localStorage and used ONLY to call
   api.anthropic.com directly from this page. UXMirror has no server, so
   there is nothing else it could do with the key even if it wanted to.
   ========================================================================= */

const AIEngine = (() => {
  const KEY_STORAGE = 'uxmirror_api_key';

  function getKey() { return localStorage.getItem(KEY_STORAGE) || ''; }
  function setKey(k) { if (k) localStorage.setItem(KEY_STORAGE, k.trim()); else localStorage.removeItem(KEY_STORAGE); }
  function hasKey() { return !!getKey(); }

  async function callClaude(prompt, { maxTokens = 1200 } = {}) {
    const key = getKey();
    if (!key) throw new Error('No API key set.');

    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      throw new Error(`API request failed (${resp.status}). ${body.slice(0, 200)}`);
    }
    const data = await resp.json();
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
    return text;
  }

  function buildAnalysisPrompt(context) {
    return `You are a senior product designer giving a direct, specific critique. Analyze the following product input and respond ONLY with strict JSON, no markdown fences, no preamble, matching exactly this shape:

{
  "executive_summary": "2-3 sentence summary of overall impression",
  "domains": {
    "visual_design": {"score": 0-10, "strengths": ["..."], "weaknesses": ["..."]},
    "ux": {"score": 0-10, "strengths": ["..."], "weaknesses": ["..."]},
    "business": {"score": 0-10, "strengths": ["..."], "weaknesses": ["..."]},
    "marketing": {"score": 0-10, "strengths": ["..."], "weaknesses": ["..."]}
  },
  "priority_improvements": ["specific, actionable item", "..."],
  "quick_wins": ["small specific fix", "..."]
}

Be specific to what is actually described below — never generic. Keep every string under 160 characters.

INPUT CONTEXT:
Stack detected: ${context.stack.join(', ') || 'unknown'}
Headline/H1: ${context.h1 || 'none detected'}
Deterministic findings so far: ${JSON.stringify(context.deterministicSummary).slice(0, 3000)}
Raw HTML excerpt (truncated): ${(context.htmlExcerpt || '').slice(0, 4000)}
`;
  }

  async function enrichAnalysis(context) {
    const raw = await callClaude(buildAnalysisPrompt(context));
    const cleaned = raw.replace(/```json|```/g, '').trim();
    try { return JSON.parse(cleaned); }
    catch (e) { throw new Error('AI response could not be parsed as JSON.'); }
  }

  async function chat(question, reportSummary) {
    const prompt = `You are answering a question about a UX/design analysis report, as the analyst who wrote it. Be concise, specific, and practical (under 200 words unless the question needs more).

REPORT SUMMARY:
${JSON.stringify(reportSummary).slice(0, 4000)}

QUESTION: ${question}`;
    return callClaude(prompt, { maxTokens: 800 });
  }

  async function suggestRedesign(reportSummary, focusArea) {
    const prompt = `You are a senior product designer. Based on this analysis report, propose a concrete redesign direction for the area: "${focusArea}".
Respond with strict JSON only: {"rationale": "2-3 sentences", "changes": ["specific change 1", "specific change 2", "specific change 3", "specific change 4"]}. No markdown fences.

REPORT SUMMARY:
${JSON.stringify(reportSummary).slice(0, 4000)}`;
    const raw = await callClaude(prompt, { maxTokens: 900 });
    const cleaned = raw.replace(/```json|```/g, '').trim();
    try { return JSON.parse(cleaned); }
    catch (e) { return { rationale: raw, changes: [] }; }
  }

  return { getKey, setKey, hasKey, enrichAnalysis, chat, suggestRedesign };
})();
