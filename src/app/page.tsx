import { redirect } from "next/navigation";

// There is no public site. Signed-in people land on the dashboard; everyone else is sent to sign in.
export default function Home() {
  redirect("/app");
}
