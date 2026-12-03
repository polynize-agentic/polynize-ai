/**
 * PAM ON OPENAI (D129 amended 3 December 2026). Server only.
 *
 * Marrs: "if OpenAI are an approved vendor and that kicks two people off the list, that's great." The
 * Tools and Services Register approves OpenAI (the AI model inside the Polynize platform); OpenRouter,
 * the Google model behind it, and Exa (its web search) are not on it. So when OPENAI_API_KEY is set,
 * every call Pam makes (the CRM chat, reading meetings, the morning research and its web search) goes
 * to OpenAI and nowhere else. Without the key she stays on OpenRouter as before, and the Daily update
 * page says so.
 *
 * The rest of Pam is written against the Chat Completions shape (messages, tools, tool_calls). OpenAI's
 * current models do tool calling through the Responses API, so this file translates a Chat-shaped
 * request into a Responses request and the answer back. Pure functions, so the tests hold the mapping.
 */

export const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';

/** GPT-6.2 Sol: OpenAI's "balance intelligence and cost" model, for everyday work and agents. */
export const DEFAULT_OPENAI_MODEL = 'gpt-6.2-sol';

export function openAiModel(): string {
  return process.env.PAM_OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
}

export function onOpenAi(): boolean {
  return !!process.env.OPENAI_API_KEY?.trim();
}

type ChatToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type ChatMessage = { role: string; content?: string | null; tool_calls?: ChatToolCall[]; tool_call_id?: string };
type ChatTool = { type: 'function'; function: { name: string; description?: string; parameters?: unknown } };

export type ChatShapedResponse = {
  choices?: { message?: { content?: string | null; tool_calls?: ChatToolCall[]; annotations?: { url_citation?: { url: string; title?: string } }[] } }[];
  error?: { message?: string };
};

/** A Chat Completions body in, the Responses API body out. `web` adds OpenAI's own web search tool. */
export function toResponsesBody(body: Record<string, unknown>, model: string, opts: { web?: boolean } = {}): Record<string, unknown> {
  const input: unknown[] = [];
  for (const m of (Array.isArray(body.messages) ? body.messages : []) as ChatMessage[]) {
    if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: m.tool_call_id ?? '', output: m.content ?? '' });
      continue;
    }
    if (m.content) input.push({ role: m.role === 'system' ? 'developer' : m.role, content: m.content });
    for (const tc of m.tool_calls ?? []) {
      input.push({ type: 'function_call', call_id: tc.id, name: tc.function.name, arguments: tc.function.arguments });
    }
  }
  const tools: unknown[] = ((Array.isArray(body.tools) ? body.tools : []) as ChatTool[]).map((t) => ({
    type: 'function',
    name: t.function.name,
    description: t.function.description ?? '',
    parameters: t.function.parameters ?? { type: 'object', properties: {} },
  }));
  if (opts.web) tools.push({ type: 'web_search' });

  const out: Record<string, unknown> = {
    model,
    input,
    // Nothing kept on OpenAI's side beyond its standard 30-day abuse monitoring.
    store: false,
    reasoning: { effort: process.env.PAM_OPENAI_EFFORT?.trim() || 'medium' },
  };
  if (tools.length) out.tools = tools;
  if (tools.length && body.tool_choice) out.tool_choice = body.tool_choice;
  // Reasoning counts against this limit, so keep Pam's generous budgets and add room for the thinking.
  if (typeof body.max_tokens === 'number') out.max_output_tokens = body.max_tokens + 4000;
  const rf = body.response_format as { type?: string } | undefined;
  if (rf?.type === 'json_object') out.text = { format: { type: 'json_object' } };
  return out;
}

type ResponsesItem = {
  type?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: { type?: string; text?: string; annotations?: { type?: string; url?: string; title?: string }[] }[];
};

/** A Responses API answer back into the Chat shape the rest of Pam reads. */
export function fromResponses(json: { output?: ResponsesItem[]; error?: { message?: string } | null }): ChatShapedResponse {
  if (json.error?.message) return { error: { message: json.error.message } };
  const texts: string[] = [];
  const toolCalls: ChatToolCall[] = [];
  const annotations: { url_citation: { url: string; title?: string } }[] = [];
  for (const item of json.output ?? []) {
    if (item.type === 'function_call' && item.name) {
      toolCalls.push({ id: item.call_id ?? '', type: 'function', function: { name: item.name, arguments: item.arguments ?? '{}' } });
    }
    if (item.type === 'message') {
      for (const c of item.content ?? []) {
        if (c.type === 'output_text' && c.text) texts.push(c.text);
        for (const a of c.annotations ?? []) {
          if (a.type === 'url_citation' && a.url) annotations.push({ url_citation: { url: a.url, title: a.title } });
        }
      }
    }
  }
  return {
    choices: [
      {
        message: {
          content: texts.join('\n').trim() || null,
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
          ...(annotations.length ? { annotations } : {}),
        },
      },
    ],
  };
}

/** One call to OpenAI, Chat-shaped in and out. */
export async function callOpenAi(body: Record<string, unknown>, opts: { web?: boolean } = {}): Promise<ChatShapedResponse> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error('OpenAI is not connected (OPENAI_API_KEY is not set).');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const res = await fetch(OPENAI_RESPONSES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(toResponsesBody(body, openAiModel(), opts)),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as { output?: ResponsesItem[]; error?: { message?: string } | null };
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${json.error?.message ?? 'no detail'}`);
    return fromResponses(json);
  } finally {
    clearTimeout(timer);
  }
}
