"use client";

import { createContext, useContext } from "react";
import type { BrowserSession } from "./session";

export type Person = { id: string; username: string; display_name: string };
export type PublicProfile = Person & { bio: string | null };
export type Profile = Omit<PublicProfile, "username" | "display_name"> & {
  username: string | null;
  display_name: string | null;
  phone_number: string;
  onboarding_required: boolean;
};

export const Account = createContext<{
  client: BrowserSession;
  me: Profile | null;
  update: (profile: Profile) => void;
} | null>(null);

export function useAccount() {
  const value = useContext(Account);
  if (!value) throw new Error("Missing account provider");
  return value;
}
