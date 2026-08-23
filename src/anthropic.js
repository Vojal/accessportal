import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { config } from "./config.js";
import { UserError, NotConnectedError } from "./errors.js";
import {
  BRAND_SYSTEM_PROMPT,
  PLATFORM_RULES,
  buildAnglePrompt,
} from "./brand.js";

export const MODEL = "claude-opus-5";

const SlideSchema = z.object({
  headline: z.string(),
  body: z.string(),
});

export const DraftSetSchema = z.object({
  linkedin: z.object({
    body: z.string(),
  }),
  instagram: z.object({
    caption: z.string(),
    slides: z.array(SlideSchema),
    hashtags: z.array(z.string()),
  }),
  facebook: z.object({
    body: z.string(),
  }),
});

let client;
function getClient() {
  if (!config.anthropicApiKey) {
    throw new NotConnectedError(
      "ANTHROPIC_API_KEY is not set. Add it to .env (see .env.example).",
    );
  }
  client ??= new Anthropic({ apiKey: config.anthropicApiKey });
  return client;
}

/**
 * Generate one platform-tailored draft set from a content angle.
 * Returns { drafts, usage }.
 */
export async function generateDrafts({ angle, notes }) {
  if (!angle?.trim()) throw new UserError("An angle is required.");

  const response = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system: `${BRAND_SYSTEM_PROMPT}\n\n${PLATFORM_RULES}`,
    thinking: { type: "adaptive" },
    output_config: {
      effort: "high",
      format: betaZodOutputFormat(DraftSetSchema),
    },
    messages: [{ role: "user", content: buildAnglePrompt({ angle, notes }) }],
  });

  if (response.stop_reason === "refusal") {
    throw new UserError(
      "Claude declined to write this angle" +
        (response.stop_details?.explanation
          ? `: ${response.stop_details.explanation}`
          : ". Try rephrasing the angle."),
      422,
    );
  }
  if (!response.parsed_output) {
    throw new UserError(
      "Claude returned a response that didn't parse into the draft schema. Try again.",
      502,
    );
  }

  return {
    drafts: response.parsed_output,
    usage: {
      input_tokens: response.usage.input_tokens,
      output_tokens: response.usage.output_tokens,
    },
  };
}

/** Map any thrown error onto an HTTP status + message for the local API. */
export function describeError(error) {
  if (error instanceof UserError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof Anthropic.AuthenticationError) {
    return { status: 401, message: "ANTHROPIC_API_KEY was rejected." };
  }
  if (error instanceof Anthropic.RateLimitError) {
    return { status: 429, message: "Rate limited by the Claude API. Retry in a moment." };
  }
  if (error instanceof Anthropic.BadRequestError) {
    return { status: 400, message: `Claude API rejected the request: ${error.message}` };
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return { status: 503, message: "Could not reach the Claude API." };
  }
  if (error instanceof Anthropic.APIError) {
    return { status: error.status ?? 502, message: `Claude API error: ${error.message}` };
  }
  return { status: 500, message: error.message || "Draft generation failed." };
}
