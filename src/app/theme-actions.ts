"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { THEME_COOKIE } from "@/lib/theme";

/** Switch this device between the light and dark look. A display preference only, so no sign-in is needed. */
export async function setTheme(form: FormData) {
  const theme = form.get("theme") === "dark" ? "dark" : "light";
  (await cookies()).set(THEME_COOKIE, theme, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/", "layout");
}
