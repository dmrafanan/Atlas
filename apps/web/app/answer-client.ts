import type { AnswerPayload } from "./atlas-data";

export async function fetchAnswer(
  query: string,
  userGroups: string[],
  apiBase: string | null,
  demoAnswer: (query: string, userGroups: string[]) => AnswerPayload,
  conversation?: {conversationId:string;requestId:string},
): Promise<{ payload: AnswerPayload; live: boolean }> {
  if (!apiBase) {
    return { payload: demoAnswer(query, userGroups), live: false };
  }

  let response: Response;
  try {
    response = await fetch(`${apiBase}/v1/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, user_groups: userGroups, top_k: 5, ...(conversation?{conversation_id:conversation.conversationId,request_id:conversation.requestId}:{}) }),
      credentials: "include",
      // The server's configurable LLM timeout is at most 60 seconds.
      signal: AbortSignal.timeout(65000),
    });
  } catch {
    throw new Error("The answer service could not be reached in time. Please try again.");
  }

  if (!response.ok) {
    const messages: Record<number, string> = {
      502: "The answer service could not produce a validated answer. Please try again.",
      503: "The answer service is unavailable. Check the server's model and API key configuration, or try again later.",
      504: "Answer generation timed out. Please try again.",
    };
    throw new Error(messages[response.status] ?? "The answer request failed. Please try again.");
  }

  return { payload: (await response.json()) as AnswerPayload, live: true };
}
