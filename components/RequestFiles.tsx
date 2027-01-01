"use client";

import { useRef } from "react";
import { Err, primary } from "@/components/FormParts";
import { Confirm } from "@/components/settings/parts";
import { useAction } from "@/components/useAction";

export function AddFile({ requestId }: { requestId: string }) {
  const { run, error, setError, busy } = useAction();
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} className="mt-4" onSubmit={async e => {
      e.preventDefault();
      const f = new FormData(form.current!);
      if (!(f.get("file") as File)?.size) return setError("Choose a file first");
      if (await run("upload", { url: `/api/requisitions/${requestId}/attachments`, body: f })) form.current?.reset();
    }}>
      <label className="text-sm text-gray-600" htmlFor="request-file">Add a quote, drawing or other file (PDF, JPG or PNG, up to 4 MB)</label>
      <div className="mt-1.5 flex flex-wrap gap-2.5">
        <input id="request-file" name="file" type="file" accept="application/pdf,image/jpeg,image/png" className="min-w-0 flex-1 basis-64 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 outline-none file:mr-3 file:rounded file:border-0 file:bg-brand-soft file:px-3 file:py-1 file:text-sm file:text-brand focus:border-brand focus:ring-1 focus:ring-brand" />
        <button disabled={busy} className={primary}>{busy ? "Uploading…" : "Upload"}</button>
      </div>
      <Err>{error}</Err>
    </form>
  );
}

export const RemoveFile = ({ requestId, fileId, name }: { requestId: string; fileId: string; name: string }) =>
  <Confirm label="Remove" question={`Remove ${name}?`} yes="Remove" call={{ url: `/api/requisitions/${requestId}/attachments/${fileId}`, method: "DELETE" }} />;
