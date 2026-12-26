import { api } from "./api";

export const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

type InstallEvent = Event & { prompt: () => Promise<void> };
export let installPrompt: InstallEvent | null = null;

export function setupApp() {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e as InstallEvent; });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}

const bytes = (s: string) => Uint8Array.from(atob((s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export async function currentSubscription() {
  if (!supported()) return null;
  return (await navigator.serviceWorker.ready).pushManager.getSubscription();
}

export async function enablePush() {
  if (!supported()) throw new Error("This browser does not support notifications");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them in the browser's site settings.");
  const { key } = await api<{ key: string }>("/push/key");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }));
  const { endpoint, keys } = sub.toJSON();
  await api("/push/subscribe", "POST", { endpoint, keys });
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api("/push/unsubscribe", "POST", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}
