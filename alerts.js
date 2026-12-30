// Turns web push alerts on and off for this device. The sending happens in the private repository.
import * as store from './store.js';

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const same = (buffer, key) => { const a = new Uint8Array(buffer || []), b = bytes(key); return a.length === b.length && a.every((x, i) => x === b[i]); };
const subscription = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();

// 'unsupported' | 'blocked' | 'on' | 'off'
export async function state(key) {
  if (!supported) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = key && await subscription();
  return sub && store.device()?.endpoint === sub.endpoint && same(sub.options.applicationServerKey, key) ? 'on' : 'off';
}

// Must start from a tap: iPhone only asks for permission then.
export async function turnOn({ box, key }) {
  if (await Notification.requestPermission() !== 'granted') return false;
  const { pushManager } = await navigator.serviceWorker.ready;
  let sub = await pushManager.getSubscription();
  if (sub && !same(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
  sub ||= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  await store.removeDevice();
  await store.addDevice(box, sub.toJSON());
  return true;
}

// Unsubscribes first: that stops the alerts even if GitHub can't be reached, and the sender then forgets the device.
export async function turnOff() {
  if (supported) await (await subscription())?.unsubscribe();
  await store.removeDevice();
}

export const newSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
