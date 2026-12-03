// Makes newly published audit results appear almost immediately.
//
// Two independent signals call onChange, so a failure of one never hides new
// results:
//  1. A Supabase Realtime subscription on audit_results (instant, when the
//     table's Realtime publication and row access allow it).
//  2. A cheap "pulse" check every few seconds that compares a tiny signature
//     (newest result time plus recent count) and only triggers a refresh when
//     it changed. The caller's slower interval and focus refresh remain as a
//     safety net.
export function startLiveResultsWatcher(supabase, onChange, { intervalMs = 15000, debounceMs = 1200 } = {}) {
  if (typeof window === "undefined") return () => {};
  let stopped = false;
  let checking = false;
  let lastSignature = null;
  let debounceId = null;
  let channel = null;

  function notify(reason) {
    if (stopped) return;
    window.clearTimeout(debounceId);
    debounceId = window.setTimeout(() => { if (!stopped) onChange(reason); }, debounceMs);
  }

  async function check() {
    if (stopped || checking || document.visibilityState === "hidden") return;
    checking = true;
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return;
      const response = await fetch("/api/results/pulse", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) return;
      if (lastSignature !== null && payload.signature !== lastSignature) notify("pulse");
      lastSignature = payload.signature;
    } catch (_error) {
      // A failed check is retried on the next tick; it never disturbs the page.
    } finally {
      checking = false;
    }
  }

  const intervalId = window.setInterval(check, intervalMs);
  const onVisible = () => { if (document.visibilityState === "visible") check(); };
  document.addEventListener("visibilitychange", onVisible);
  check();

  try {
    channel = supabase
      .channel(`audit-results-live-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "audit_results" }, () => notify("realtime"))
      .subscribe();
  } catch (_error) {
    channel = null;
  }

  return () => {
    stopped = true;
    window.clearInterval(intervalId);
    window.clearTimeout(debounceId);
    document.removeEventListener("visibilitychange", onVisible);
    try { if (channel) supabase.removeChannel(channel); } catch (_error) { /* already closed */ }
  };
}
