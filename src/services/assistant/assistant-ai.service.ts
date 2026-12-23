import { z } from "zod";

const categorySchema = z.enum(["fiesta", "concierto", "teatro", "deportes", "general"]);
const classificationSchema = z.object({ category: categorySchema }).strict();
export type PublicSearchCategory = z.infer<typeof categorySchema>;

// Only this vocabulary is transmitted. Names, arbitrary text, location, identifiers and context stay local.
const expressions = /\b(?:bailar|baile|rumba|rumbear|farra|farrear|rockear|recital|sinfon[ií]a|orquesta|(?:ver|ir a) una obra|comedia|stand[- ]up|partido|f[uú]tbol|baloncesto|salir|divertirme|pasarla bien|finde)\b/giu;
const toolName = "classify_public_search";
const classificationInstructions = [
  "Clasifica expresiones de búsqueda de eventos en Ecuador.",
  "Bailar, baile, rumba, rumbear, farra y farrear corresponden a fiesta.",
  "Rockear, recital, sinfonía y orquesta corresponden a concierto.",
  "Ver una obra, ir a una obra, comedia y stand-up corresponden a teatro.",
  "Partido, fútbol y baloncesto corresponden a deportes.",
  "Expresiones generales como salir, divertirme, pasarla bien o finde no definen una categoría; cuando acompañan una categoría explícita, priorízala.",
  "Elige general cuando no haya una categoría clara o haya categorías incompatibles. Solo llama a la función indicada.",
].join(" ");
let day = "";
let requests = 0;
let active = 0;
let successful = 0;
let failed = 0;

// Log only aggregate counts. No message, credentials, provider payload or identifiers.
setInterval(() => {
  if (requests) console.info("[assistant-ai] aggregate", { day, requests, successful, failed, active });
}, 60 * 60_000).unref();

export async function classifyPublicSearch(message: string, signal: AbortSignal): Promise<PublicSearchCategory | undefined> {
  const model = process.env.ASSISTANT_AI_MODEL;
  if (process.env.ASSISTANT_AI_ENABLED !== "true" || !model || !process.env.OPENAI_API_KEY || signal.aborted) return;
  const terms = [...new Set(message.match(expressions)?.map(term => term.toLowerCase()) ?? [])];
  if (!terms.length) return;
  const today = new Date().toISOString().slice(0, 10);
  if (day !== today) { day = today; requests = 0; successful = 0; failed = 0; }
  const configured = Number(process.env.ASSISTANT_AI_DAILY_LIMIT ?? 100);
  const limit = Number.isSafeInteger(configured) && configured >= 0 && configured <= 10000 ? configured : 0;
  if (requests >= limit || active >= 2) return;

  requests++;
  active++;
  let classified = false;
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.OPENAI_API_KEY, "Content-Type": "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]),
      body: JSON.stringify({
        model,
        // Luna supports no reasoning; a short closed-label classification needs no reasoning tokens.
        ...(/^gpt-6-luna(?:-|$)/.test(model) ? { reasoning: { effort: "none" } } : {}),
        store: false,
        max_output_tokens: 200,
        instructions: classificationInstructions,
        input: terms.join(", "),
        tools: [{
          type: "function", name: toolName, description: "Clasifica el tipo de evento público.",
          strict: true,
          parameters: {
            type: "object", additionalProperties: false, required: ["category"],
            properties: { category: { type: "string", enum: categorySchema.options } },
          },
        }],
        tool_choice: { type: "function", name: toolName },
        parallel_tool_calls: false,
      }),
    });
    if (!response.ok) return;
    const data = await response.json();
    if (data.status !== "completed" || !Array.isArray(data.output)) return;
    const calls = data.output.filter((item: { type?: string } | null) => item?.type === "function_call");
    if (calls.length !== 1 || calls[0].name !== toolName || typeof calls[0].arguments !== "string" || calls[0].arguments.length > 200) return;
    const parsed = classificationSchema.safeParse(JSON.parse(calls[0].arguments));
    classified = parsed.success;
    return parsed.success ? parsed.data.category : undefined;
  } catch {
    // The deterministic search remains available on timeout, refusal and transport failures.
    return;
  } finally {
    active--;
    if (day === today) {
      if (classified) successful++;
      else failed++;
    }
  }
}
