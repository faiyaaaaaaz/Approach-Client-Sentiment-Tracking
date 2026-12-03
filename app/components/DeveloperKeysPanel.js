"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import {
  DEFAULT_EXPIRY_DAYS,
  DEVELOPER_ENDPOINTS,
  DEVELOPER_SCOPES,
  DEVELOPER_SCOPE_KEYS,
  MAX_EXPIRY_DAYS,
  MIN_EXPIRY_DAYS,
  RATE_LIMIT_PER_MINUTE,
} from "../../lib/developerApiCatalog";

const API_PATH = "/api/admin/developer-keys";

function formatDateTime(value) {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function computeStatus(row) {
  if (row.revoked_at) return "revoked";
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return "expired";
  return "active";
}

export default function DeveloperKeysPanel({ session }) {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState([]);
  const [expiresInDays, setExpiresInDays] = useState(String(DEFAULT_EXPIRY_DAYS));
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState("");
  const [revealed, setRevealed] = useState(null);
  const [copied, setCopied] = useState("");
  const [notice, setNotice] = useState("");
  const [revokingId, setRevokingId] = useState("");

  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-app-domain";
  const allSelected = scopes.length === DEVELOPER_SCOPE_KEYS.length;

  const getToken = useCallback(async () => {
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) return data.session.access_token;
    } catch {
      // fall through to the session prop
    }
    return session?.access_token || "";
  }, [session?.access_token]);

  const request = useCallback(
    async (path, init = {}) => {
      const token = await getToken();
      if (!token) throw new Error("Your session expired. Sign in again.");
      const response = await fetch(path, {
        ...init,
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || "The request failed.");
      return payload;
    },
    [getToken]
  );

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const payload = await request(API_PATH);
      setKeys(Array.isArray(payload.keys) ? payload.keys : []);
    } catch (error) {
      setLoadError(error?.message || "Could not load developer keys.");
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  function toggleScope(scope) {
    setScopes((current) => (current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope]));
  }

  async function copyText(label, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied((current) => (current === label ? "" : current)), 2000);
    } catch {
      setCopied("");
      setNotice("Copy failed. Select the text and copy it manually.");
    }
  }

  async function handleCreate(event) {
    event.preventDefault();
    if (creating) return;
    setFormError("");
    setNotice("");

    const days = Number(expiresInDays);
    if (!name.trim()) return setFormError("Enter a name for the key.");
    if (!scopes.length) return setFormError("Select at least one scope.");
    if (!Number.isFinite(days) || days < MIN_EXPIRY_DAYS || days > MAX_EXPIRY_DAYS) {
      return setFormError(`Expiry must be between ${MIN_EXPIRY_DAYS} and ${MAX_EXPIRY_DAYS} days.`);
    }

    setCreating(true);
    try {
      const payload = await request(API_PATH, {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), scopes, expiresInDays: Math.floor(days) }),
      });
      setRevealed({ plainKey: payload.plainKey, name: payload.key?.name || name.trim(), expiresAt: payload.key?.expires_at });
      setKeys(Array.isArray(payload.keys) ? payload.keys : keys);
      setName("");
      setScopes([]);
      setExpiresInDays(String(DEFAULT_EXPIRY_DAYS));
    } catch (error) {
      setFormError(error?.message || "Could not create the key.");
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(row) {
    if (revokingId) return;
    if (!window.confirm(`Revoke "${row.name}"? Apps using this key will stop working immediately.`)) return;
    setRevokingId(row.id);
    setNotice("");
    try {
      const payload = await request(`${API_PATH}?id=${encodeURIComponent(row.id)}`, { method: "DELETE" });
      setKeys(Array.isArray(payload.keys) ? payload.keys : keys);
      setNotice(`Revoked ${row.name}.`);
    } catch (error) {
      setNotice(error?.message || "Could not revoke the key.");
    } finally {
      setRevokingId("");
    }
  }

  const curlExample = useMemo(
    () =>
      revealed
        ? `curl -H "Authorization: Bearer ${revealed.plainKey}" \\\n  "${origin}/api/dev/health"`
        : `curl -H "Authorization: Bearer nxd_<id>_<secret>" \\\n  "${origin}/api/dev/health"`,
    [revealed, origin]
  );

  return (
    <section className="panel wide admin-section-panel dk-panel" aria-labelledby="dk-heading">
      <style>{`
        .dk-panel { display: grid; gap: 22px; }
        .dk-panel h2, .dk-panel h3 { margin: 0; }
        .dk-block { display: grid; gap: 14px; padding: 18px; background: var(--card); border: 1px solid var(--border); border-radius: 12px; }
        .dk-block > header p { margin: 4px 0 0; color: var(--muted); font-size: 0.9rem; }
        .dk-form { display: grid; gap: 14px; }
        .dk-row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 14px; }
        .dk-field { display: grid; gap: 6px; font-size: 0.88rem; color: var(--muted); }
        .dk-field input { padding: 9px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--raised); color: var(--text); font: inherit; }
        .dk-field input:focus-visible, .dk-scope input:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
        .dk-scope-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; color: var(--muted); font-size: 0.88rem; }
        .dk-scopes { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
        .dk-scope { display: flex; gap: 9px; align-items: flex-start; padding: 9px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--raised); color: var(--text); cursor: pointer; }
        .dk-scope span { display: grid; gap: 2px; font-size: 0.88rem; }
        .dk-scope code { font-size: 0.76rem; color: var(--muted); }
        .dk-scope input { margin-top: 3px; accent-color: var(--brand); }
        .dk-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
        .dk-link { background: none; border: 0; padding: 0; color: var(--brand); cursor: pointer; font: inherit; }
        .dk-link:hover { color: var(--brand-hover); text-decoration: underline; }
        .dk-error { padding: 10px 12px; border-radius: 8px; border: 1px solid var(--danger); color: var(--danger); background: var(--raised); font-size: 0.9rem; }
        .dk-notice { padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); color: var(--text); background: var(--raised); font-size: 0.9rem; }
        .dk-reveal { border-color: var(--warning); }
        .dk-secret, .dk-code { margin: 0; padding: 12px; border-radius: 8px; background: var(--raised); border: 1px solid var(--border); color: var(--text); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.82rem; overflow-x: auto; white-space: pre; user-select: all; }
        .dk-warn { margin: 0; color: var(--warning); font-size: 0.88rem; }
        .dk-table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
        .dk-table { width: 100%; border-collapse: collapse; font-size: 0.86rem; min-width: 760px; }
        .dk-table th, .dk-table td { padding: 10px 12px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--border); color: var(--text); }
        .dk-table th { color: var(--muted); font-weight: 600; background: var(--raised); white-space: nowrap; }
        .dk-table tr:last-child td { border-bottom: 0; }
        .dk-table code { font-size: 0.78rem; }
        .dk-muted { color: var(--muted); }
        .dk-badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 0.76rem; font-weight: 600; border: 1px solid currentColor; }
        .dk-badge.active { color: var(--success); }
        .dk-badge.expired { color: var(--warning); }
        .dk-badge.revoked { color: var(--danger); }
        .dk-chips { display: flex; flex-wrap: wrap; gap: 4px; }
        .dk-chip { padding: 1px 7px; border-radius: 6px; background: var(--raised); border: 1px solid var(--border); font-size: 0.74rem; color: var(--muted); }
        .dk-danger { padding: 5px 11px; border-radius: 8px; border: 1px solid var(--danger); background: transparent; color: var(--danger); cursor: pointer; font: inherit; font-size: 0.82rem; }
        .dk-danger:hover:not(:disabled) { background: var(--raised); }
        .dk-danger:disabled { opacity: 0.55; cursor: not-allowed; }
        @media (max-width: 640px) { .dk-row { grid-template-columns: 1fr; } .dk-block { padding: 14px; } }
      `}</style>

      <div className="section-head">
        <div>
          <p className="eyebrow">Platform owner only</p>
          <h2 id="dk-heading">Developer Keys</h2>
          <p className="muted">
            Create read-only keys for developers. Keys can view data but never run audits, call OpenAI or Intercom, or change anything. Each key is limited to {RATE_LIMIT_PER_MINUTE} requests per minute and every request is logged.
          </p>
        </div>
      </div>

      {revealed ? (
        <div className="dk-block dk-reveal" role="status">
          <header>
            <h3>Copy your new key</h3>
            <p>
              {revealed.name} expires {formatDateTime(revealed.expiresAt)}.
            </p>
          </header>
          <p className="dk-warn">This key is shown once. Store it now. If you lose it, revoke it and create a new one.</p>
          <pre className="dk-secret">{revealed.plainKey}</pre>
          <div>
            <div className="dk-muted" style={{ fontSize: "0.85rem", marginBottom: 6 }}>Example request</div>
            <pre className="dk-code">{curlExample}</pre>
          </div>
          <div className="dk-actions">
            <button type="button" className="primary-btn" onClick={() => copyText("key", revealed.plainKey)}>
              {copied === "key" ? "Copied" : "Copy key"}
            </button>
            <button type="button" className="secondary-btn" onClick={() => copyText("curl", curlExample)}>
              {copied === "curl" ? "Copied" : "Copy curl command"}
            </button>
            <button type="button" className="dk-link" onClick={() => setRevealed(null)}>
              I stored the key, hide it
            </button>
          </div>
        </div>
      ) : null}

      <form className="dk-block" onSubmit={handleCreate} noValidate>
        <header>
          <h3>Create a key</h3>
          <p>Choose only the scopes the developer needs.</p>
        </header>

        <div className="dk-row">
          <label className="dk-field">
            Name
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Example: Reporting script" autoComplete="off" />
          </label>
          <label className="dk-field">
            Expires in (days, {MIN_EXPIRY_DAYS} to {MAX_EXPIRY_DAYS})
            <input type="number" min={MIN_EXPIRY_DAYS} max={MAX_EXPIRY_DAYS} step={1} value={expiresInDays} onChange={(event) => setExpiresInDays(event.target.value)} />
          </label>
        </div>

        <div>
          <div className="dk-scope-head">
            <span>
              Scopes ({scopes.length} of {DEVELOPER_SCOPE_KEYS.length} selected)
            </span>
            <button type="button" className="dk-link" onClick={() => setScopes(allSelected ? [] : [...DEVELOPER_SCOPE_KEYS])}>
              {allSelected ? "Clear all" : "Select all"}
            </button>
          </div>
          <div className="dk-scopes" style={{ marginTop: 8 }}>
            {DEVELOPER_SCOPES.map((scope) => (
              <label className="dk-scope" key={scope.key} title={scope.description}>
                <input type="checkbox" checked={scopes.includes(scope.key)} onChange={() => toggleScope(scope.key)} />
                <span>
                  {scope.label}
                  <code>{scope.key}</code>
                </span>
              </label>
            ))}
          </div>
        </div>

        {formError ? <div className="dk-error" role="alert">{formError}</div> : null}

        <div className="dk-actions">
          <button type="submit" className="primary-btn" disabled={creating}>
            {creating ? "Creating..." : "Create key"}
          </button>
        </div>
      </form>

      <div className="dk-block">
        <header>
          <h3>Your keys</h3>
          <p>Only a one-way digest is stored. Revoked and expired keys stop working immediately.</p>
        </header>

        {notice ? <div className="dk-notice" role="status">{notice}</div> : null}

        {loading ? (
          <div className="empty-box">Loading keys...</div>
        ) : loadError ? (
          <div className="dk-error" role="alert">
            {loadError}{" "}
            <button type="button" className="dk-link" onClick={loadKeys}>
              Try again
            </button>
          </div>
        ) : keys.length === 0 ? (
          <div className="empty-box">No developer keys yet. Create one above.</div>
        ) : (
          <div className="dk-table-wrap">
            <table className="dk-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Prefix</th>
                  <th>Scopes</th>
                  <th>Expires</th>
                  <th>Last used</th>
                  <th>Requests</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((row) => {
                  const status = computeStatus(row);
                  const rowScopes = Array.isArray(row.scopes) ? row.scopes : [];
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.name}</strong>
                        <div className="dk-muted">Created {formatDateTime(row.created_at)}</div>
                      </td>
                      <td>
                        <span className={`dk-badge ${status}`}>{status}</span>
                      </td>
                      <td>
                        <code>{row.prefix}...</code>
                      </td>
                      <td>
                        <div className="dk-chips">
                          {rowScopes.length === DEVELOPER_SCOPE_KEYS.length ? (
                            <span className="dk-chip">all scopes</span>
                          ) : (
                            rowScopes.map((scope) => (
                              <span className="dk-chip" key={scope}>
                                {scope}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td>{formatDateTime(row.expires_at)}</td>
                      <td>
                        {formatDateTime(row.last_used_at)}
                        {row.last_used_path ? <div className="dk-muted"><code>{row.last_used_path}</code></div> : null}
                      </td>
                      <td>{Number(row.request_count || 0).toLocaleString()}</td>
                      <td>
                        {status === "revoked" ? (
                          <span className="dk-muted">Revoked {formatDateTime(row.revoked_at)}</span>
                        ) : (
                          <button type="button" className="dk-danger" disabled={revokingId === row.id} onClick={() => handleRevoke(row)}>
                            {revokingId === row.id ? "Revoking..." : "Revoke key"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="dk-block">
        <header>
          <h3>Endpoint reference</h3>
          <p>
            Send the key as <code>Authorization: Bearer nxd_...</code> or <code>x-api-key</code>. All endpoints are GET only and return JSON with no caching.
          </p>
        </header>
        <div className="dk-table-wrap">
          <table className="dk-table">
            <thead>
              <tr>
                <th>Endpoint</th>
                <th>Scope</th>
                <th>What it returns</th>
                <th>Query parameters</th>
              </tr>
            </thead>
            <tbody>
              {DEVELOPER_ENDPOINTS.map((endpoint) => (
                <tr key={endpoint.path}>
                  <td>
                    <code>GET {endpoint.path}</code>
                  </td>
                  <td>{endpoint.scope ? <code>{endpoint.scope}</code> : <span className="dk-muted">any valid key</span>}</td>
                  <td>{endpoint.description}</td>
                  <td className="dk-muted">{endpoint.params || "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
