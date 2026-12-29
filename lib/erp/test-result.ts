export type TestResult = { ok: boolean; message: string };

/** What an answer from the supplier address really tells us, and no more than that. */
export function readTestAnswer(name: string, status: number): TestResult {
  if (status >= 200 && status < 300) return { ok: true, message: `${name} answered normally. No supplier has been sent.` };
  if (status === 405) return { ok: true, message: `Reached ${name}. It only takes records being sent, so the sign-in details get their first real check when you send a supplier.` };
  if (status === 401 || status === 403) return { ok: false, message: `Reached ${name}, but it refused these sign-in details (${status}).` };
  if (status === 404) return { ok: false, message: `Reached ${name}, but it has nothing at /veltriance/suppliers, where supplier records are sent. Your integration team needs to add that address.` };
  if (status >= 300 && status < 400) return { ok: false, message: `${name} redirected us somewhere else (${status}), often a sign-in page. Check the address.` };
  if (status >= 500) return { ok: false, message: `Reached ${name}, but it reported a problem of its own (${status}). Try again later.` };
  return { ok: false, message: `Reached ${name}, but it didn't accept the request (${status}).` };
}
