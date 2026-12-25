import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Brand } from "@/components/Layout";
import { Button, Field } from "@/components/ui";
import { api, type User } from "@/lib/api";
import { fluidSimulation } from "@/lib/fluid";

export function Login() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const qc = useQueryClient();
  const navigate = useNavigate();

  useEffect(() => {
    if (!canvas.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    try { return fluidSimulation(canvas.current); } catch { return; /* no WebGL: the CSS background remains */ }
  }, []);

  const login = useMutation({
    mutationFn: () => api<User>("/auth/login", "POST", { email, password }),
    onSuccess: (user) => { qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" }); qc.setQueryData(["me"], user); navigate("/", { replace: true }); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); login.mutate(); };

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4">
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(115%_95%_at_50%_46%,rgb(4_5_12/0.7)_0%,rgb(4_5_12/0.68)_24%,rgb(4_5_12/0.46)_52%,rgb(4_5_12/0.12)_100%)]" />
      <form onSubmit={submit} className="relative w-full max-w-sm animate-rise rounded-[2rem] border border-white/15 bg-base/60 p-7 backdrop-blur-xl">
        <Brand />
        <h1 className="mt-6 text-3xl font-medium leading-tight tracking-tight">Every task, on record.</h1>
        <p className="mb-6 mt-2 text-sm text-muted">Sign in to your office work diary.</p>
        <Field label="Email" className="mb-3"><input className="field" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className="field" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {login.error && <p role="alert" className="mt-3 text-sm text-pink-300">{login.error.message}</p>}
        <Button type="submit" className="mt-6 w-full" disabled={login.isPending}>{login.isPending ? "Signing in" : "Sign in"}</Button>
      </form>
    </main>
  );
}
