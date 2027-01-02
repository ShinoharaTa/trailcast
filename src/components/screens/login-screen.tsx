"use client";

import { useEffect } from "react";
import type { NavigationProps } from "@/lib/use-navigation";
import { useAuthStore } from "@/lib/stores/auth-store";
import { LandingScreen } from "@/components/screens/landing-screen";
import { AppHeader } from "@/components/ui/app-header";

/**
 * `/login` パス用。ランディング (= ログインフォーム埋込) を表示し、
 * ログインが成立したら home (Dashboard) に replace で遷移する。
 * /login に戻るエントリを残したくないので必ず replace を使う。
 * ログインが要る画面の差し替えにも使い、戻るとホームへのリンクを上の余白に置く。
 */
export function LoginScreen({ navigate, back, backPath }: NavigationProps) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  useEffect(() => {
    if (
      isAuthenticated &&
      typeof window !== "undefined" &&
      window.location.pathname === "/login"
    ) {
      navigate("home", {}, { replace: true, reset: true });
    }
  }, [isAuthenticated, navigate]);

  return (
    <div className="relative">
      <LandingScreen />
      <div className="absolute inset-x-0 top-0 mx-auto max-w-6xl px-5 pt-2">
        <AppHeader navigate={navigate} back={back} backPath={backPath} account={false} />
      </div>
    </div>
  );
}
