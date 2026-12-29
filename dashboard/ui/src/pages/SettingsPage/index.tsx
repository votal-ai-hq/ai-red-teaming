import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Plug,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthStore } from "@/stores/authStore";
import {
  deleteLlmKey,
  getAwsSubscription,
  listLlmKeys,
  saveLlmKey,
  testLlmKey,
  type AwsSubscription,
  type LlmKeysResponse,
  type LlmKeyTestResult,
  type LlmProviderStatus,
} from "@/api/settings";

/**
 * Settings → LLM provider keys: an organization brings its own API key per
 * provider. Its scans, planning and judging then use that key instead of the
 * platform's. Keys are write-only: after saving, only the last 4 characters
 * are ever shown.
 */

function fmtDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { dateStyle: "medium" });
}

function errorText(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^API error \d+: /, "");
}

export default function SettingsPage() {
  const role = useAuthStore((s) => s.user?.role);
  // Without sign-in (local instance) everyone manages keys; otherwise admins only
  const canEdit = !role || role === "admin";
  const [data, setData] = useState<LlmKeysResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setLoadError(null);
    return listLlmKeys()
      .then(setData)
      .catch((e) => setLoadError(errorText(e)));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Shown only to organizations that came from AWS Marketplace; null for everyone else
  const [aws, setAws] = useState<AwsSubscription | null>(null);
  useEffect(() => {
    getAwsSubscription()
      .then(setAws)
      .catch(() => {});
  }, []);

  const configured = data?.providers.filter((p) => p.organizationKey).length ?? 0;

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex items-start gap-2.5">
        <KeyRound className="w-5 h-5 mt-0.5 text-primary" />
        <div>
          <h1 className="text-lg font-semibold text-foreground">Settings</h1>
          <p className="text-xs text-muted-foreground">Organization-wide settings for scans and evaluations.</p>
        </div>
      </div>

      {aws && (
        <section aria-labelledby="aws-heading" className="rounded-xl border border-border bg-card px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="aws-heading" className="text-sm font-semibold text-foreground">
              AWS Marketplace subscription
            </h2>
            <span
              className={
                aws.status === "active"
                  ? "rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-strong"
                  : "rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-[11px] font-medium text-danger-strong"
              }
            >
              {aws.status === "active" ? "Active" : "Ended"}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {aws.status === "active"
              ? "This organization is billed through AWS Marketplace."
              : "The subscription has ended. Past results stay available, but new scans can't be started until you subscribe again."}
          </p>
          {aws.status === "active" && (
            <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-xs">
              {Object.entries(aws.entitlements).map(([unit, quantity]) => (
                <div key={unit} className="contents">
                  <dt className="text-muted-foreground">{unit}</dt>
                  <dd className="text-foreground">{quantity}</dd>
                </div>
              ))}
              {aws.termEndsAt && (
                <div className="contents">
                  <dt className="text-muted-foreground">Current term ends</dt>
                  <dd className="text-foreground">{new Date(aws.termEndsAt).toLocaleDateString()}</dd>
                </div>
              )}
            </dl>
          )}
          {aws.listingUrl && (
            <a
              href={aws.listingUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-block text-xs font-medium text-primary underline"
            >
              {aws.status === "active" ? "Manage on AWS Marketplace" : "Subscribe again on AWS Marketplace"}
            </a>
          )}
        </section>
      )}

      <section aria-labelledby="llm-keys-heading" className="rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="llm-keys-heading" className="text-sm font-semibold text-foreground">
              LLM provider keys
            </h2>
            {data && (
              <span className="text-xs text-muted-foreground">
                {configured} of {data.providers.length} providers use your key
              </span>
            )}
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted-foreground">
            Add your own API key for any provider. Scans, test planning and judging then run on your account with that
            provider: you control the spend, rate limits and data agreements.{" "}
            {data &&
              (data.serverKeysAllowed
                ? "Providers without your key use the platform's key where one is available."
                : "Your organization needs its own key for each provider it uses.")}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Lock className="h-3 w-3" />
              Keys are write-only: after saving, only the last 4 characters are shown
            </span>
            {data?.encryptedAtRest && <span>Encrypted at rest (AES-256-GCM)</span>}
          </div>
          {data && !data.encryptedAtRest && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning-strong">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                This server stores keys unencrypted on its disk (file readable only by the server user). Set{" "}
                <code>MASTER_ENCRYPTION_KEY</code> to encrypt them.
              </span>
            </div>
          )}
          {!canEdit && (
            <div className="mt-3 text-xs text-muted-foreground">Only admins can add or change keys.</div>
          )}
        </div>

        {loadError && <div className="px-5 py-4 text-sm text-danger-strong">Could not load keys: {loadError}</div>}
        {!data && !loadError && (
          <div className="flex items-center gap-2 px-5 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}
        {data && (
          <ul className="divide-y divide-border">
            {data.providers.map((p) => (
              <ProviderRow
                key={p.id}
                provider={p}
                canEdit={canEdit}
                editing={editing === p.id}
                onEdit={() => setEditing(p.id)}
                onClose={() => setEditing(null)}
                onChanged={refresh}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function StatusBadge({ p }: { p: LlmProviderStatus }) {
  if (p.organizationKey) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-strong">
        <CheckCircle2 className="h-3 w-3" /> Your key {p.organizationKey.keyHint}
      </span>
    );
  }
  if (p.serverKey) {
    return (
      <span className="inline-flex items-center rounded-full border border-info-border bg-info-soft px-2 py-0.5 text-[11px] font-medium text-info-strong">
        Platform key
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
      Not set
    </span>
  );
}

function TestResult({ result }: { result: LlmKeyTestResult }) {
  return (
    <div
      role="status"
      className={`flex items-center gap-1.5 text-xs ${result.ok ? "text-success-strong" : "text-danger-strong"}`}
    >
      {result.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
      {result.message}
    </div>
  );
}

function ProviderRow({
  provider: p,
  canEdit,
  editing,
  onEdit,
  onClose,
  onChanged,
}: {
  provider: LlmProviderStatus;
  canEdit: boolean;
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const own = p.organizationKey;
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(own?.baseUrl ?? "");
  const [apiVersion, setApiVersion] = useState(own?.apiVersion ?? "");
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LlmKeyTestResult | null>(null);

  useEffect(() => {
    if (editing) {
      setApiKey("");
      setBaseUrl(own?.baseUrl ?? "");
      setApiVersion(own?.apiVersion ?? "");
      setError(null);
      setResult(null);
    }
  }, [editing, own?.baseUrl, own?.apiVersion]);

  const input = () => ({
    ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    ...(p.baseUrl !== "none" ? { baseUrl } : {}),
    ...(p.apiVersionDefault ? { apiVersion } : {}),
  });

  const save = async () => {
    setBusy("save");
    setError(null);
    setResult(null);
    try {
      await saveLlmKey(p.id, input());
      setApiKey("");
      onClose();
      await onChanged();
      // Check the saved key right away; a failed check keeps the key saved
      setBusy("test");
      setResult(await testLlmKey(p.id));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const test = async (unsaved: boolean) => {
    setBusy("test");
    setError(null);
    setResult(null);
    try {
      setResult(await testLlmKey(p.id, unsaved ? input() : {}));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove your ${p.label} key? Scans will use ${p.serverKey ? "the platform key" : "no key"} for ${p.label}.`)) return;
    setBusy("remove");
    setError(null);
    setResult(null);
    try {
      await deleteLlmKey(p.id);
      await onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const keyNeeded = !own && !(p.keyOptionalWithBaseUrl && baseUrl.trim());
  const canSave =
    !busy && (!!apiKey.trim() || (!!own && p.baseUrl !== "none")) && !(keyNeeded && !apiKey.trim()) &&
    !(p.baseUrl === "required" && !baseUrl.trim());
  const fieldId = (f: string) => `llm-${p.id}-${f}`;

  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{p.label}</span>
            <StatusBadge p={p} />
          </div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {own
              ? [own.baseUrl && `${p.baseUrlLabel ?? "Base URL"} ${own.baseUrl}`, own.updatedAt && `updated ${fmtDate(own.updatedAt)}`]
                  .filter(Boolean)
                  .join(" · ")
              : p.exampleModels?.length
                ? `Models like ${p.exampleModels.join(", ")}`
                : ""}
          </div>
        </div>
        {canEdit && !editing && (
          <div className="flex items-center gap-1.5">
            {own && (
              <Button variant="ghost" size="sm" onClick={() => test(false)} disabled={!!busy} aria-label={`Test ${p.label} key`}>
                {busy === "test" ? <Loader2 className="animate-spin" /> : <Plug />} Test
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={onEdit} disabled={!!busy}>
              {own ? "Change" : "Add key"}
            </Button>
            {own && (
              <Button
                variant="ghost"
                size="sm"
                onClick={remove}
                disabled={!!busy}
                aria-label={`Remove ${p.label} key`}
                className="text-danger-strong hover:text-danger-strong"
              >
                {busy === "remove" ? <Loader2 className="animate-spin" /> : <Trash2 />}
              </Button>
            )}
          </div>
        )}
      </div>

      {!editing && result && (
        <div className="mt-2">
          <TestResult result={result} />
        </div>
      )}
      {!editing && error && <div className="mt-2 text-xs text-danger-strong">{error}</div>}

      {editing && (
        <form
          className="mt-3 space-y-3 rounded-lg border border-border bg-muted/40 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) save();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <label htmlFor={fieldId("key")} className="text-xs font-medium text-foreground">
                API key{" "}
                {(own || p.keyOptionalWithBaseUrl) && (
                  <span className="font-normal text-muted-foreground">
                    {own ? `(leave blank to keep ${own.keyHint || "the saved key"})` : "(optional for a self-hosted endpoint)"}
                  </span>
                )}
              </label>
              <Input
                id={fieldId("key")}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={own ? "••••••••" : `Paste your ${p.label} key`}
                autoFocus
              />
              {p.keyUrl && (
                <a
                  href={p.keyUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 text-[11px] text-info-strong hover:underline"
                >
                  Get an API key from {p.label} <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {p.baseUrl !== "none" && (
              <div className="space-y-1">
                <label htmlFor={fieldId("url")} className="text-xs font-medium text-foreground">
                  {p.baseUrlLabel ?? "Base URL"}{" "}
                  <span className="font-normal text-muted-foreground">{p.baseUrl === "required" ? "(required)" : "(optional)"}</span>
                </label>
                <Input
                  id={fieldId("url")}
                  type="url"
                  spellCheck={false}
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={
                    p.defaultBaseUrl ?? (p.id === "azure" ? "https://myresource.openai.azure.com" : "https://gateway.example.com/v1")
                  }
                />
              </div>
            )}
            {p.apiVersionDefault && (
              <div className="space-y-1">
                <label htmlFor={fieldId("ver")} className="text-xs font-medium text-foreground">
                  API version <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <Input
                  id={fieldId("ver")}
                  value={apiVersion}
                  onChange={(e) => setApiVersion(e.target.value)}
                  placeholder={p.apiVersionDefault}
                />
              </div>
            )}
          </div>
          {result && <TestResult result={result} />}
          {error && <div className="text-xs text-danger-strong">{error}</div>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={!canSave}>
              {busy === "save" ? <Loader2 className="animate-spin" /> : null}
              Save{own ? " changes" : " key"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => test(true)}
              disabled={!!busy || (keyNeeded && !apiKey.trim()) || (p.baseUrl === "required" && !baseUrl.trim())}
            >
              {busy === "test" ? <Loader2 className="animate-spin" /> : <Plug />} Test without saving
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={!!busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
