import { redirect } from "next/navigation";

/** Orders are no longer written here: every one starts as a request. Kept for old links. */
export default function NewOrderPage() { redirect("/intake"); }
