"use client";
import { useState } from "react";
import { ALLOWED_HOSTS, AIConfig, AIError, DEFAULTS, Provider, complete, currentModel, hasKey, emptyConfig, saveConfig } from "@/lib/ai";
import { describeStorageError } from "@/lib/store";

export default function AISetup({ cfg, onChange }: { cfg: AIConfig; onChange: (c: AIConfig) => void }) {
  const [draft, setDraft] = useState<AIConfig>(cfg);
  const [status, setStatus] = useState<{ ok: boolean; text: string; fix?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  const setProvider = (p: Provider) => setDraft({ ...draft, provider: p, baseUrl: DEFAULTS[p].baseUrl, model: DEFAULTS[p].model });
  const save = async () => {
    try { await saveConfig(draft); onChange(draft); setStatus({ ok: true, text: "Saved on this device." }); }
    catch (err) { setStatus({ ok: false, text: `The key was not saved. ${describeStorageError(err)}` }); }
  };
  const test = async () => {
    setBusy(true); setStatus(null);
    try {
      const r = await complete(draft, "You are a connection test.", [{ role: "user", content: "Reply with the single word OK." }]);
      let saved = true;
      try { await saveConfig(draft); } catch { saved = false; }
      onChange(draft);
      setStatus({ ok: true, text: `Connected. Model replied: ${r.slice(0, 40)}${saved ? "" : " The key could not be saved on this device."}` });
    }
    catch (e) {
      const fix = e instanceof AIError ? e.suggestedModel : undefined;
      setStatus({ ok: false, text: e instanceof AIError ? e.message : "Unexpected error.", fix: fix && fix !== draft.model.trim() ? fix : undefined });
    }
    setBusy(false);
  };
  const remove = async () => {
    const e = emptyConfig();
    try { await saveConfig(e); setStatus({ ok: true, text: "Key removed from this device." }); }
    catch (err) { setStatus({ ok: false, text: `The key could not be removed. ${describeStorageError(err)}` }); return; }
    onChange(e); setDraft(e);
  };
  const field = "w-full rounded-lg border border-line-strong bg-bg px-3 py-3 text-[15px] outline-none";

  return (
    <div className="space-y-3 p-4">
      <p className="text-sm text-dim">Bring your own key. It is stored only in this browser and sent only to the provider you pick, directly from your phone. MindCraft has no server.</p>
      <div className="flex gap-2">
        {(["gemini", "openai"] as Provider[]).map((p) => (
          <button key={p} onClick={() => setProvider(p)} className={`flex-1 rounded-lg px-3 py-3 text-sm ${draft.provider === p ? "border border-on-accent bg-accent font-medium text-black" : "border border-line-strong bg-panel"}`}>{DEFAULTS[p].label}</button>
        ))}
      </div>
      <label className="block text-xs text-dim">API key
        <div className="mt-1 flex gap-2">
          <input type={show ? "text" : "password"} value={draft.apiKey} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })} placeholder={draft.provider === "gemini" ? "AIza…" : "sk-…"} autoComplete="off" autoCapitalize="off" spellCheck={false} className={field} />
          <button onClick={() => setShow(!show)} className="rounded-lg border border-line-strong bg-panel px-3 text-sm">{show ? "Hide" : "Show"}</button>
        </div>
      </label>
      <label className="block text-xs text-dim">Model
        <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} autoCapitalize="off" spellCheck={false} className={`${field} mt-1`} />
        {draft.provider === "gemini" && <span className="mt-1 block text-[11px] text-dim">Current default: {DEFAULTS.gemini.model}. Google retires model names now and then; if you get a 404, the error names the replacement.</span>}
      </label>
      <label className="block text-xs text-dim">Base URL
        <input value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} autoCapitalize="off" spellCheck={false} className={`${field} mt-1`} />
      </label>
      <label className="flex items-center gap-3 rounded-lg bg-panel px-3 py-3 text-sm"><input type="checkbox" checked={draft.remember} onChange={(e) => setDraft({ ...draft, remember: e.target.checked })} className="accent-[#a78bfa]" />Remember the key on this device<span className="ms-auto text-xs text-dim">{draft.remember ? "saved" : "this session only"}</span></label>
      {draft.provider === "openai" && <p className="text-xs text-dim">Works with OpenAI-compatible endpoints over https that allow browser requests (CORS). For safety only these hosts are allowed: {ALLOWED_HOSTS.filter((h) => !h.includes("googleapis")).join(", ")}.</p>}
      {draft.provider === "gemini" && <p className="text-xs text-dim">Get a free key at aistudio.google.com/apikey.</p>}
      <div className="flex gap-2">
        <button disabled={busy || !hasKey(draft)} onClick={test} className="flex-1 rounded-lg border border-on-accent bg-accent px-4 py-3 font-medium text-black disabled:opacity-40">{busy ? "Testing…" : "Save and test"}</button>
        <button disabled={!hasKey(draft)} onClick={save} className="rounded-lg border border-line-strong bg-panel px-4 py-3 disabled:opacity-40">Save</button>
      </div>
      {status && <div className={`rounded-lg p-3 text-sm ${status.ok ? "bg-panel text-ink" : "bg-red-950 text-red-300"}`}>
        <p>{status.text}</p>
        {status.fix && <button onClick={() => { setDraft({ ...draft, model: status.fix! }); setStatus({ ok: true, text: `Model set to ${status.fix}. Tap "Save and test".` }); }} className="mt-2 rounded-lg border border-on-accent bg-accent px-3 py-2 font-medium text-black">Use {status.fix}</button>}
      </div>}
      {hasKey(cfg) && <button onClick={remove} className="text-sm text-red-400">Remove key from this device</button>}
    </div>
  );
}
