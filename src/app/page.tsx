import { redirect } from "next/navigation";
import { currentUser } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export default async function Root() {
  redirect((await currentUser()) ? "/inicio" : "/login");
}
