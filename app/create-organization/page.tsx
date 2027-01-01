"use client";

import { useState } from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { Entrance } from "@/components/Entrance";
import { Err, Field, field, primary, textButton } from "@/components/FormParts";
import { useAction } from "@/components/useAction";

export default function CreateOrganizationPage() {
  const { run, error, busy } = useAction();
  const [form, setForm] = useState({ organizationName: "", name: "", email: "" });
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [k]: e.target.value }));
  const send = async () => { if (await run("go", { url: "/api/organizations", body: form })) setSent(true); };

  if (sent) return (
    <Entrance>
      <MailCheck aria-hidden="true" className="size-9 text-brand" />
      <h1 className="mt-4 text-2xl font-semibold text-gray-900">Check your email</h1>
      <p className="mt-2 text-sm leading-relaxed text-gray-600">We&apos;ve sent a link to <strong className="break-words font-semibold text-gray-900">{form.email}</strong>. Open it to choose your password and go into your new workspace. It works for 24 hours.</p>
      <p className="mt-4 text-sm leading-relaxed text-gray-600">Nothing after a few minutes? Look in your spam folder, or <button type="button" onClick={() => setSent(false)} className={textButton}>check the address and send it again</button>.</p>
    </Entrance>
  );

  return (
    <Entrance>
      <h1 className="text-2xl font-semibold text-gray-900">Start your free trial</h1>
      <p className="mt-1 text-sm text-gray-600">14 days with every part of Ocriwa. No card needed.</p>
      <form onSubmit={e => { e.preventDefault(); send(); }} className="mt-6 space-y-4">
        <Field label="Company name"><input required minLength={2} maxLength={120} autoComplete="organization" value={form.organizationName} onChange={set("organizationName")} className={field} /></Field>
        <Field label="Your name"><input required maxLength={120} autoComplete="name" value={form.name} onChange={set("name")} className={field} /></Field>
        <Field label="Work email"><input required type="email" autoComplete="email" value={form.email} onChange={set("email")} className={field} /></Field>
        <p className="text-sm text-gray-500">Use your company&apos;s address, not a personal one like Gmail. It decides which company the workspace belongs to.</p>
        <Err>{error}</Err>
        <button disabled={!!busy} className={`${primary} w-full justify-center`}>{busy ? "Sending…" : "Email me a link"}</button>
      </form>
      <p className="mt-6 text-sm text-gray-600">Already have an account? <Link href="/login" className="font-medium text-brand hover:underline">Sign in</Link></p>
    </Entrance>
  );
}
