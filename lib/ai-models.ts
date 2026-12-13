/** Which model does each AI surface ask, and why.
 *
 *  Before this file every surface asked the same model: the one string in AI settings. That is one setting
 *  doing five different jobs. Answering from your notes needs a model that reads the retrieved passages and
 *  writes a true answer; turning an answer into a note needs one that follows a format and invents nothing;
 *  tags, tasks and a translation need a short answer from one note and are wasted on a large model; a review
 *  of the week needs the longest context the provider has; a merge of two notes must not summarise a line
 *  away. And semantic search is not a chat model at all.
 *
 *  So: one resolver (`modelFor`), one table of roles with the reason for each, one mapping from feature to
 *  role, and one place in the request path where the model is chosen. A person can override any single
 *  feature, and the override is the thing the app then reports as the model in use.
 */
import type { AIFeature, AIConfig, Msg } from "./ai";
import { complete } from "./ai";
import { EMBEDDING_PROVIDERS, embeddingConfigOf } from "./embedding-providers";

/** The kinds of work an AI surface can do. Not one per button: two features with the same demand on a model
 *  should get the same answer, or the table is a list of special cases nobody can reason about. */
export const AI_ROLES = {
  answer: {
    label: "Answering from your notes",
    why: "Reads the passages found in this space and writes the answer. A weaker model here shows up as a vague or wrong answer, so this role is the one that deserves the best model you have.",
  },
  write: {
    label: "Writing into your notes",
    why: "Turns an answer into a note, or drafts one from what you picked. It has to follow the shape exactly and add no facts, which is a different demand from answering well.",
  },
  quick: {
    label: "Short jobs on one note",
    why: "Tags, tasks, a summary, related notes, a translation, an action on a selection. One note in, a short answer out: a small fast model does these as well and costs a fraction.",
  },
  review: {
    label: "Reviewing the week",
    why: "Reads many notes at once and has to hold all of them, so it wants the longest context your provider offers.",
  },
  merge: {
    label: "Merging duplicates",
    why: "Combines two notes without losing a line. A model that summarises instead of merging deletes work, which is the one failure this role must not have.",
  },
  embed: {
    label: "Semantic search",
    why: "Not a chat model: the embedding model turns notes and questions into vectors. It is fixed per provider, because not every provider offers one and not every one reads Arabic.",
  },
} as const;

export type AIRole = keyof typeof AI_ROLES;

/** Which role each surface asks. Every feature in AI settings has a row here, so a new surface has to choose
 *  a role rather than silently inherit whatever the chat model happens to be. */
export const FEATURE_ROLE: Record<AIFeature, AIRole> = {
  ask: "answer",
  draft: "write",
  write: "write",
  summarize: "quick",
  tasks: "quick",
  related: "quick",
  tags: "quick",
  translate: "quick",
  selection: "quick",
  weekly: "review",
  duplicates: "merge",
  hidden: "embed",
};

export type ModelChoice = {
  role: AIRole;
  /** The model id that will be sent. Empty only when there is none to name - no chat model set, or no
   *  embedding model for the chosen provider - which the settings table shows as "not set" rather than
   *  guessing at a model on the person's key. */
  model: string;
  /** Where that id came from, in the words the settings screen uses. */
  source: "your override" | "your chat model" | "the provider's embedding model" | "not set";
  why: string;
};

/** The chat model a role falls back to. There is one chat model setting, deliberately: a provider's model
 *  list is the person's to choose from, and inventing a second default per role would be a model name this
 *  app guessed at on their key. The roles differ in what they *ask*, and the table says so. */
const chatModelOf = (cfg: AIConfig) => cfg.model.trim();

/** The model a feature will actually use, and why. This is the only place that decides it. */
export function modelFor(feature: AIFeature, cfg: AIConfig): ModelChoice {
  const role = FEATURE_ROLE[feature];
  const why = AI_ROLES[role].why;
  if (role === "embed") {
    const embed = embeddingConfigOf(cfg);
    if (!embed) return { role, model: "", source: "not set", why };
    const model = embed.model || EMBEDDING_PROVIDERS[embed.provider].model;
    return { role, model, source: "the provider's embedding model", why };
  }
  const override = cfg.models?.[feature]?.trim();
  if (override) return { role, model: override, source: "your override", why };
  const model = chatModelOf(cfg);
  return { role, model, source: model ? "your chat model" : "not set", why };
}

/** Every feature's model, in the order AI settings lists them. One call for the settings table, so the table
 *  and the request path can never disagree about what a feature will send. */
export function modelTable(cfg: AIConfig): { feature: AIFeature; label: string; choice: ModelChoice }[] {
  return (Object.keys(FEATURE_ROLE) as AIFeature[]).map((feature) => ({ feature, label: FEATURE_LABELS[feature], choice: modelFor(feature, cfg) }));
}

/** The labels AI settings already uses, repeated here so the resolver has no import cycle with lib/ai. */
const FEATURE_LABELS: Record<AIFeature, string> = {
  ask: "Ask your notes",
  draft: "Draft a note",
  summarize: "Summarize a note",
  tasks: "Make tasks",
  related: "Related notes",
  weekly: "Weekly review",
  tags: "Suggest tags",
  duplicates: "Find duplicates",
  translate: "Translate a note",
  selection: "Act on a selection",
  hidden: "Hidden links",
  write: "Write notes",
};

/** Sends a request for one surface: the role decides the model, and the model is reported back with the
 *  answer so the UI can say which one wrote it. */
export async function completeFor(
  feature: AIFeature,
  cfg: AIConfig,
  system: string,
  messages: Msg[],
  signal?: AbortSignal,
): Promise<{ text: string; choice: ModelChoice }> {
  const choice = modelFor(feature, cfg);
  const text = await complete(cfg, system, messages, signal, choice.model);
  return { text, choice };
}
