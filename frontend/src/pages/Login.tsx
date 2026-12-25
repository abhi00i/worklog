import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Brand } from "@/components/Layout";
import { Button, Field } from "@/components/ui";
import { api, type User } from "@/lib/api";
import { fluidSimulation } from "@/lib/fluid";

export function Login() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [userId, setUserId] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [again, setAgain] = useState("");
  const state = useQuery({ queryKey: ["setup"], queryFn: () => api<{ needed: boolean }>("/setup") });
  const setup = state.data?.needed ?? false;
  const [password, setPassword] = useState("");
  const qc = useQueryClient();
  const navigate = useNavigate();

  useEffect(() => {
    if (!canvas.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    try { return fluidSimulation(canvas.current); } catch { return; /* no WebGL: the CSS background remains */ }
  }, []);

  const login = useMutation({
    mutationFn: () => {
      if (setup && password !== again) return Promise.reject(new Error("The two passwords do not match"));
      return setup
        ? api<User>("/setup", "POST", { code, user_id: userId, name, password })
        : api<User>("/auth/login", "POST", { user_id: userId, password });
    },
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
        <p className="mb-6 mt-2 text-sm text-muted">{setup ? "First-time setup: create the CA / Admin account." : "Sign in to your office work diary."}</p>
        {setup && <Field label="Setup code (from the server settings)" className="mb-3"><input className="field" type="password" autoComplete="off" required value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
        {setup && <Field label="Your name" className="mb-3"><input className="field" autoComplete="name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field>}
        <Field label="User ID" className="mb-3"><input className="field uppercase" autoComplete="username" autoCapitalize="characters" required minLength={setup ? 3 : 1} placeholder={setup ? "CAADMIN01" : ""} value={userId} onChange={(e) => setUserId(e.target.value)} /></Field>
        <Field label={setup ? "Password (10+ characters)" : "Password"}><input className="field" type="password" autoComplete={setup ? "new-password" : "current-password"} required minLength={setup ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {setup && <Field label="Repeat password" className="mt-3"><input className="field" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} /></Field>}
        {login.error && <p role="alert" className="mt-3 text-sm text-pink-300">{login.error.message}</p>}
        <Button type="submit" className="mt-6 w-full" disabled={login.isPending}>{login.isPending ? "Please wait" : setup ? "Create Admin account" : "Sign in"}</Button>
      </form>
    </main>
  );
}
