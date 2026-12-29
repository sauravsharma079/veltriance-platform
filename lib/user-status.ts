// Someone's sign-in is the authId on their record, and every page and endpoint looks people up by it. Parking it
// behind the same prefix used for people who haven't accepted yet therefore shuts them out everywhere at once, and
// drops them from the lists of people who can approve, cover for someone or be notified. Nothing is lost: making
// them active again puts it back.
const PARKED = "pending_off_";

export const isParked = (authId: string | null) => !!authId?.startsWith(PARKED);

/** The authId a person should have once their status is `status`. */
export function authIdFor(status: string | null | undefined, authId: string | null): string | null {
  if (status === "INACTIVE") return authId && !authId.startsWith("pending_") ? PARKED + authId : authId;
  return status === "ACTIVE" && isParked(authId) ? authId!.slice(PARKED.length) : authId;
}

/** Anyone who hasn't been deactivated. Written out because "not INACTIVE" alone would also drop people with no status set. */
export const NOT_DEACTIVATED = { OR: [{ inviteStatus: null }, { inviteStatus: { not: "INACTIVE" } }] };
