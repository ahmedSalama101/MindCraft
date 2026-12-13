"use client";
import { useState, type ReactNode } from "react";
import { AI_PROVIDERS, AI_FEATURES, AIError, OFF_BY_DEFAULT, aiProvider, chooseAIProvider, complete, emptyConfig, featureOn, hasKey, saveAIFeatures, saveConfig, type AIConfig, type AIFeature, type AIProvider } from "@/lib/ai";
import { EMBEDDING_PROVIDERS, embeddingProvider } from "@/lib/embedding-providers";
import { AI_ROLES, FEATURE_ROLE, modelFor, type AIRole } from "@/lib/ai-models";
import { describeStorageError } from "@/lib/store";

const field = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm";
const button = "rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-40";

export default function AISetup({ cfg, onChange, semantic, indexing }: { cfg: AIConfig; onChange: (c: AIConfig) => void; semantic: ReactNode; indexing: boolean }) {
  const [draft, setDraft] = useState<AIConfig>(cfg);
  const [status, setStatus] = useState<{ ok: boolean; text: string; fix?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const selected = aiProvider(draft);
  const provider = selected ? AI_PROVIDERS[selected] : undefined;
  const spec = embeddingProvider(selected) ? EMBEDDING_PROVIDERS[selected] : null;
  const privacy = provider && "privacy" in provider ? provider.privacy : spec?.privacy;
  const dirty = draft.baseUrl !== cfg.baseUrl || draft.model !== cfg.model || draft.apiKey !== cfg.apiKey
    || draft.remember !== cfg.remember || (draft.togetherEndpoint ?? "") !== (cfg.togetherEndpoint ?? "");

  const save = async (value: AIConfig, text: string) => {
    setBusy(true);
    try { await saveConfig(value); onChange(value); setStatus({ ok: true, text }); return true; }
    catch (err) { setStatus({ ok: false, text: `AI settings were not saved. ${describeStorageError(err)}` }); return false; }
    finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true); setStatus(null);
    try {
      const r = await complete(draft, "You are a connection test.", [{ role: "user", content: "Reply with the single word OK." }]);
      await save(draft, `Connected. Model replied: ${r.slice(0, 40)}`);
    } catch (e) {
      const fix = e instanceof AIError ? e.suggestedModel : undefined;
      setStatus({ ok: false, text: e instanceof AIError ? e.message : "Unexpected error.", fix: fix && fix !== draft.model.trim() ? fix : undefined });
    } finally { setBusy(false); }
  };
  const toggle = async (id: AIFeature) => {
    const features = { ...cfg.features, [id]: !featureOn(cfg, id) };
    setBusy(true);
    try {
      await saveAIFeatures(features);
      onChange({ ...cfg, features });
      setDraft((before) => ({ ...before, features }));
      setStatus({ ok: true, text: `${AI_FEATURES[id]} ${features[id] ? "is on" : "is off"}.` });
    } catch (err) { setStatus({ ok: false, text: describeStorageError(err) }); }
    finally { setBusy(false); }
  };
  /** The features that share a role, in AI settings' own order. */
  const featuresOfRole = (role: AIRole) => (Object.keys(FEATURE_ROLE) as AIFeature[]).filter((f) => FEATURE_ROLE[f] === role);
  /** What a role will send right now, and whether every feature in it agrees. */
  const roleModel = (role: AIRole) => {
    const choices = featuresOfRole(role).map((f) => modelFor(f, draft));
    const models = [...new Set(choices.map((c) => c.model))];
    return { model: models.length === 1 ? models[0] : "", mixed: models.length > 1, source: choices[0]?.source ?? "not set" };
  };
  /** A model named for one role: written to every feature in it, because the role is the job. An empty value
   *  clears the overrides and hands the role back to the chat model. */
  const setRoleModel = async (role: AIRole, value: string) => {
    const models = { ...draft.models };
    for (const f of featuresOfRole(role)) {
      if (value.trim()) models[f] = value.trim();
      else delete models[f];
    }
    const next = { ...draft, models };
    setDraft(next);
    await save(next, value.trim() ? `${AI_ROLES[role].label}: ${value.trim()}.` : `${AI_ROLES[role].label} goes back to your chat model.`);
  };

  const remove = async () => {
    const empty = { ...cfg, apiKey: emptyConfig().apiKey, remember: true };
    if (await save(empty, "Shared key removed from this device.")) setDraft(empty);
  };

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Shared AI settings</h3>
        <p className="text-xs text-dim">One provider and key for all AI features. MindCraft sends requests straight from this device, only when you use a feature. Saving a key does not send anything.</p>
        <label className="block space-y-1 text-sm"><span>AI provider</span>
          <select className={field} value={selected ?? ""} disabled={busy || indexing} onChange={(e) => {
            setDraft(chooseAIProvider(draft, e.target.value as AIProvider)); setStatus(null);
          }}>{!selected && <option value="" disabled>Choose a supported provider</option>}{Object.entries(AI_PROVIDERS).map(([id, value]) => <option key={id} value={id}>{value.label}</option>)}</select>
        </label>
        {privacy && <p className="rounded-lg border border-line px-3 py-2 text-xs leading-relaxed">{privacy}</p>}
        <label className="block text-sm">Shared API key
          <div className="mt-1 flex gap-2">
            <input type={show ? "text" : "password"} value={draft.apiKey} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })} disabled={busy || indexing} placeholder={selected === "gemini" ? "AIza…" : "Your provider key"} autoComplete="off" autoCapitalize="off" spellCheck={false} className={field} />
            <button onClick={() => setShow(!show)} className={button}>{show ? "Hide" : "Show"}</button>
          </div>
        </label>
        <label className="block text-sm">Chat model
          <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} disabled={busy || indexing} autoCapitalize="off" spellCheck={false} className={`${field} mt-1`} placeholder="Model ID from your provider" />
          <span className="mt-1 block text-xs text-dim">Your default model: every job below uses it unless you name a different one. Semantic search uses the embedding model below.</span>
        </label>
        {selected === "together" && <label className="block text-sm">Dedicated Together embedding endpoint
          <input value={draft.togetherEndpoint ?? ""} onChange={(e) => setDraft({ ...draft, togetherEndpoint: e.target.value })} disabled={busy || indexing} placeholder="your-project/endpoint-name" autoCapitalize="off" spellCheck={false} className={`${field} mt-1`} />
          <span className="mt-1 block text-xs text-dim">Only needed for semantic search. No serverless embedding model is available.</span>
        </label>}
        <label className="flex items-center gap-2 text-xs text-dim"><input type="checkbox" checked={draft.remember} disabled={busy || indexing} onChange={(e) => setDraft({ ...draft, remember: e.target.checked })} />Remember the shared key on this device</label>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || indexing || !dirty || !selected} onClick={() => void save(draft, "AI settings saved on this device.")} className={`${button} bg-accent font-medium text-[rgb(var(--on-accent))]`}>Save AI settings</button>
          <button disabled={busy || indexing || !selected || !hasKey(draft) || !draft.model.trim()} onClick={test} className={button}>Save and test chat</button>
          {hasKey(cfg) && <button disabled={busy || indexing} onClick={remove} className={`${button} text-red-400`}>Remove shared key</button>}
        </div>
        {status && <div role="status" className={`rounded-lg p-3 text-sm ${status.ok ? "bg-panel text-ink" : "bg-red-950 text-red-300"}`}>
          <p>{status.text}</p>
          {status.fix && <button onClick={() => { setDraft({ ...draft, model: status.fix! }); setStatus(null); }} className={`mt-2 ${button}`}>Use {status.fix}</button>}
        </div>}
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Which model does what</h3>
        <p className="text-xs text-dim">Each row is a job, not a button: features that ask the same thing of a model share a model. Leave a row empty to use your chat model.</p>
        {(Object.keys(AI_ROLES) as AIRole[]).map((role) => {
          const { model, mixed, source } = roleModel(role);
          const features = featuresOfRole(role);
          return (
            <div key={role} className="rounded-lg bg-panel px-3 py-2 text-sm" data-testid={`ai-role-${role}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{AI_ROLES[role].label}</span>
                <span className="text-xs text-dim" data-testid={`ai-role-model-${role}`}>{mixed ? "different models" : model || "not set"}</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-dim">{AI_ROLES[role].why}</p>
              <p className="mt-1 text-xs text-dim">{features.map((f) => AI_FEATURES[f]).join(" · ")}{!mixed && model ? ` · ${source}` : ""}</p>
              {role !== "embed" && (
                <input
                  key={`${role}-${model}`}
                  defaultValue={mixed ? "" : (draft.models?.[features[0]] ?? "")}
                  onBlur={(e) => { const v = e.target.value; if (v.trim() !== (draft.models?.[features[0]] ?? "").trim()) void setRoleModel(role, v); }}
                  disabled={busy || indexing}
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={`Model for this job (now: ${model || "not set"})`}
                  aria-label={`Model for ${AI_ROLES[role].label}`}
                  className={`${field} mt-2 text-xs`}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">AI features</h3>
        {(Object.entries(AI_FEATURES) as [AIFeature, string][]).map(([id, label]) => (
          <div key={id} className="flex items-center justify-between gap-3 rounded-lg bg-panel px-3 py-2 text-sm">
            <span>{label}
              {id === "related" && <span className="ms-2 text-xs text-dim">On-device only</span>}
              {OFF_BY_DEFAULT.has(id) && <span className="ms-2 text-xs text-dim">{featureOn(cfg, id) ? "Sends note text when used" : "Off until you turn it on"}</span>}
            </span>
            <button type="button" role="switch" aria-label={label} aria-checked={featureOn(cfg, id)} disabled={busy || indexing} onClick={() => void toggle(id)} className={button}>{featureOn(cfg, id) ? "On" : "Off"}</button>
          </div>
        ))}
        {dirty && <p className="text-xs text-dim">Save the shared settings above before turning on semantic search with a different provider or key.</p>}
        <fieldset disabled={dirty || busy} className="min-w-0">{semantic}</fieldset>
      </div>
    </div>
  );
}
