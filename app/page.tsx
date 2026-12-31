"use client";

import { BrandMark } from "@/components/BrandMark";
import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { readWorkspaceQuery } from "@/lib/workspace-address";
import { Search, ArrowRight, Plus, Clock, Building2, ChevronRight } from "lucide-react";
import { request } from "@/lib/request";

type Org = { name: string; slug: string };

const RECENT_KEY = "vt_recent_workspaces";

function getRecentWorkspaces(): Org[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function saveRecentWorkspace(org: Org) {
  const existing = getRecentWorkspaces().filter(o => o.slug !== org.slug);
  localStorage.setItem(RECENT_KEY, JSON.stringify([org, ...existing].slice(0, 5)));
}

export default function LandingPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Org[]>([]);
  const [searching, setSearching] = useState(false);
  const [focused, setFocused] = useState(false);
  const [recentWorkspaces, setRecentWorkspaces] = useState<Org[]>([]);
  const [rootDomain, setRootDomain] = useState("veltriance-platform.com");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRootDomain(window.location.host);
    setRecentWorkspaces(getRecentWorkspaces());
  }, []);

  const search = useCallback(async (q: string) => {
    if (q.length < 2) { setResults([]); return; }
    setSearching(true);
    const res = await request(`/api/orgs?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    setResults(data.orgs ?? []);
    setSearching(false);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => search(query), 250);
    return () => clearTimeout(t);
  }, [query, search]);

  function goToWorkspace(org: Org) {
    saveRecentWorkspace(org);
    const port = window.location.port;
    const portStr = port && window.location.hostname === "localhost" ? `:${port}` : "";
    const base = rootDomain.replace(/:\d+$/, "");
    const proto = window.location.protocol;
    window.location.assign(`${proto}//${org.slug}.${base}${portStr}/login`);
  }

  const direct = readWorkspaceQuery(query).slug;
  const showDropdown = focused && (query.length >= 2 || recentWorkspaces.length > 0);
  const showResults = query.length >= 2;

  return (
    <div className="min-h-screen bg-canvas flex flex-col">

      {/* Nav */}
      <nav className="flex items-center justify-between px-6 py-4 border-b border-gray-200 bg-white">
        <div className="flex items-center gap-2.5">
          <BrandMark className="size-7" />
          <span className="font-display text-lg text-gray-900 font-semibold">Ocriwa</span>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/create-organization" className="text-sm text-gray-600 hover:text-gray-900 transition-colors">
            Create workspace
          </Link>
          <a href="mailto:info@veltriance.com"
            className="text-sm font-semibold bg-brand text-white px-4 py-2 rounded-lg hover:bg-brand-hover transition-colors">
            Request demo
          </a>
        </div>
      </nav>

      {/* Hero */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 py-16">
        <div className="text-center mb-10 max-w-xl">
          <h1 className="text-4xl font-semibold text-gray-900 leading-[1.1] mb-4 sm:text-5xl">
            Sign in to your<br />
            <span className="text-brand">Ocriwa workspace</span>
          </h1>
          <p className="text-gray-500 text-sm">
            Type your full organisation name or workspace address to continue.
          </p>
        </div>

        {/* Search box */}
        <div className="w-full max-w-md relative">
          <div className={`relative flex items-center bg-white border rounded-2xl transition-all ${
            focused ? "border-brand ring-3 ring-brand/15" : "border-gray-300"
          }`}>
            <Search className={`absolute left-4 size-4 transition-colors ${focused ? "text-brand" : "text-gray-500"}`} />
            <input
              ref={inputRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setTimeout(() => setFocused(false), 150)}
              placeholder="Full organisation name or address"
              className="w-full bg-transparent text-gray-900 placeholder:text-gray-500 text-sm pl-11 pr-4 py-4 outline-none rounded-2xl"
            />
            {searching && (
              <div className="absolute right-4 size-4 border-2 border-gray-200 border-t-brand rounded-full animate-spin" />
            )}
          </div>

          {/* Dropdown */}
          {showDropdown && (
            <div className="absolute top-full mt-2 w-full bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xl z-10">
              {showResults ? (
                results.length > 0 ? (
                  <div>
                    <p className="text-xs text-gray-500 px-4 pt-3 pb-1">Results</p>
                    {results.map(org => (
                      <button key={org.slug} onClick={() => goToWorkspace(org)}
                        className="w-full flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-colors text-left">
                        <div className="flex items-center gap-3">
                          <div className="size-8 rounded-lg bg-brand-soft flex items-center justify-center shrink-0">
                            <span className="text-brand text-xs font-semibold">{org.name[0].toUpperCase()}</span>
                          </div>
                          <div>
                            <p className="text-sm font-medium text-gray-900">{org.name}</p>
                            <p className="text-xs text-gray-500">{org.slug}.{rootDomain.replace(/:\d+$/, "")}</p>
                          </div>
                        </div>
                        <ChevronRight className="size-4 text-gray-500" />
                      </button>
                    ))}
                  </div>
                ) : !searching ? (
                  <div className="px-4 py-6 text-center">
                    <p className="text-sm text-gray-500">No workspace is called exactly &ldquo;{query}&rdquo;</p>
                    <p className="text-xs text-gray-500 mt-1">Type the full name, or ask a colleague for the address.</p>
                    <Link href="/create-organization"
                      className="inline-flex items-center gap-1.5 text-xs text-brand mt-2 hover:underline">
                      <Plus className="size-3" /> Create a new workspace
                    </Link>
                  </div>
                ) : null
              ) : recentWorkspaces.length > 0 ? (
                <div>
                  <p className="text-xs text-gray-500 px-4 pt-3 pb-1 flex items-center gap-1.5">
                    <Clock className="size-3" /> Recently accessed
                  </p>
                  {recentWorkspaces.map(org => (
                    <button key={org.slug} onClick={() => goToWorkspace(org)}
                      className="w-full flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-colors text-left">
                      <div className="flex items-center gap-3">
                        <div className="size-8 rounded-lg bg-brand-soft flex items-center justify-center shrink-0">
                          <span className="text-brand text-xs font-semibold">{org.name[0].toUpperCase()}</span>
                        </div>
                        <div>
                          <p className="text-sm font-medium text-gray-900">{org.name}</p>
                          <p className="text-xs text-gray-500">{org.slug}.{rootDomain.replace(/:\d+$/, "")}</p>
                        </div>
                      </div>
                      <ChevronRight className="size-4 text-gray-500" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}

          {/* Direct URL entry hint */}
          {direct && query.length >= 2 && (
            <button
              onClick={() => goToWorkspace({ name: direct, slug: direct })}
              className="mt-2 w-full flex items-center justify-between text-xs text-gray-500 hover:text-gray-900 transition-colors px-1">
              <span>Go directly to <strong className="text-gray-900">{direct}.{rootDomain.replace(/:\d+$/, "")}</strong></span>
              <ArrowRight className="size-3.5" />
            </button>
          )}
        </div>

        {/* Divider */}
        <div className="flex items-center gap-4 w-full max-w-md my-8">
          <div className="h-px bg-gray-200 flex-1" />
          <span className="text-xs text-gray-500">or</span>
          <div className="h-px bg-gray-200 flex-1" />
        </div>

        {/* Action cards */}
        <div className="grid sm:grid-cols-2 gap-3 w-full max-w-md">
          <Link href="/create-organization"
            className="group flex items-center gap-3 bg-white border border-gray-200 rounded-2xl p-4 hover:border-brand/50 transition-all">
            <div className="size-9 rounded-xl bg-brand-soft flex items-center justify-center shrink-0">
              <Plus className="size-4.5 text-brand" />
            </div>
            <div>
              <p className="text-sm font-medium text-gray-900">Create workspace</p>
              <p className="text-xs text-gray-500">Set up a new organisation</p>
            </div>
          </Link>

          <a href="mailto:info@veltriance.com?subject=Demo Request"
            className="group flex items-center gap-3 bg-white border border-gray-200 rounded-2xl p-4 hover:border-brand/50 transition-all">
            <div className="size-9 rounded-xl bg-gray-100 flex items-center justify-center shrink-0">
              <Building2 className="size-4.5 text-gray-500" />
            </div>
            <div>
              <p className="text-sm font-medium text-gray-900">Request a demo</p>
              <p className="text-xs text-gray-500">See it in action first</p>
            </div>
          </a>
        </div>

        {/* Trusted by */}
      </div>

      {/* Footer */}
      <footer className="border-t border-gray-200 px-6 py-4 flex items-center justify-between text-xs text-gray-500">
        <span>© {new Date().getFullYear()} Ocriwa. All rights reserved.</span>
        <div className="flex items-center gap-4">
          <a href="https://veltriance.com/privacy" className="hover:text-gray-900 transition-colors">Privacy</a>
          <a href="https://veltriance.com/terms" className="hover:text-gray-900 transition-colors">Terms</a>
          <a href="mailto:info@veltriance.com" className="hover:text-gray-900 transition-colors">Contact</a>
        </div>
      </footer>
    </div>
  );
}
