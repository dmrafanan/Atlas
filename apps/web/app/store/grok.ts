// Only server-side callers supply credentials. Never forward a bearer token on redirect.
export const defaultGrokModel = "grok-4.3";
type RequestOptions = {
  key: string; model: string; name: string; instructions: string; data: unknown;
  schema: object; limit: number; timeout: number;
};
type Output = {type: string; role?: string; content?: {type: string; text?: string}[]};

export async function grokJSON({key, model, name, instructions, data, schema, limit, timeout}: RequestOptions) {
  if (!/^grok-[a-zA-Z0-9._-]+$/.test(model) || !key.trim()) throw new Error("Invalid Grok configuration.");
  const response = await fetch("https://api.x.ai/v1/responses", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: {"Content-Type": "application/json", Authorization: `Bearer ${key.trim()}`},
    body: JSON.stringify({
      model, store: false, max_output_tokens: limit,
      ...(model === "grok-4.3" ? {reasoning: {effort: "none"}} : {}),
      input: [{role: "system", content: instructions}, {role: "user", content: JSON.stringify(data)}],
      text: {format: {type: "json_schema", name, strict: true, schema}},
    }),
  });
  if (!response.ok) throw new Error("Grok unavailable.");
  const body = await response.json() as {
    status: string; output: Output[]; usage?: {input_tokens: number; output_tokens: number};
  };
  const parts = body.output.filter(item => item.type === "message" && item.role === "assistant")
    .flatMap(item => item.content ?? []);
  if (body.status !== "completed" || parts.length !== 1 || parts[0].type !== "output_text" || !parts[0].text)
    throw new Error("Incomplete Grok response.");
  const counts = body.usage;
  const usage = counts && Number.isFinite(counts.input_tokens) && Number.isFinite(counts.output_tokens)
    ? {inputTokens: counts.input_tokens, outputTokens: counts.output_tokens, model} : undefined;
  return {output: parts[0].text, usage};
}
