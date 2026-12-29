/** What someone typed to find their workspace, as a name and, when it could be one, an address ("acme" from "https://acme.app.veltriance.com/login"). */
export function readWorkspaceQuery(typed: string): { name: string; slug: string | null } {
  const name = typed.trim();
  const host = name.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#:]/)[0];
  const slug = host.split(".")[0];
  return { name, slug: /^[a-z0-9][a-z0-9-]*$/.test(slug) && !/\s/.test(host) ? slug : null };
}

/** The database treats % and _ as "anything" in a case-insensitive match, which would list every workspace. */
export const literalMatch = (text: string) => text.replace(/[\\%_]/g, "\\$&");
