"use client";

import { useState } from "react";
import { Err, Field, field, primary } from "@/components/FormParts";
import { CURRENCIES } from "@/lib/currencies";
import { request } from "@/lib/request";
import { createClient } from "@/lib/supabase/client";

/** The last step of opening a workspace: a password, and the currency they mostly buy in. */
export function OpenWorkspace({ token, company, email }: { token: string; company: string; email: string }) {
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [password, setPassword] = useState(""), [again, setAgain] = useState(""), [currency, setCurrency] = useState("USD");
  async function open() {
    if (password.length < 8) return setError("Choose a password of at least 8 characters");
    if (password !== again) return setError("The two passwords don't match");
    setBusy(true); setError(null);
    const res = await request("/api/organizations/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password, currency }) });
    if (!res.ok) { setBusy(false); return setError((await res.json()).error); }
    const { error: refused } = await createClient().auth.signInWithPassword({ email, password });
    window.location.assign(refused ? "/login" : "/home");
  }
  return (
    <>
      <h1 className="break-words text-2xl font-semibold text-gray-900">Open {company}</h1>
      <p className="mt-1 break-words text-sm text-gray-600">Your email, {email}, is confirmed. You&apos;ll be this workspace&apos;s first Admin.</p>
      <form onSubmit={e => { e.preventDefault(); open(); }} className="mt-6 space-y-4">
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <Field label="Password"><input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className={field} /></Field>
        <Field label="Password again"><input required type="password" minLength={8} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} className={field} /></Field>
        <Field label="Currency you mostly buy in"><select value={currency} onChange={e => setCurrency(e.target.value)} className={field}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Err>{error}</Err>
        <button disabled={busy} className={`${primary} w-full justify-center`}>{busy ? "Opening…" : "Open my workspace"}</button>
        <p className="text-sm text-gray-500">Your 14-day free trial starts now.</p>
      </form>
    </>
  );
}
