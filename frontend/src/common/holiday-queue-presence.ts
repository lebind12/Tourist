const channelName = "tourist-holiday-queue-presence";
const query = "active-tickets";

export async function queueFingerprint(ticketId: string) {
  const bytes = new TextEncoder().encode(ticketId);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function publishQueuePresence(fingerprint: string) {
  const channel = new BroadcastChannel(channelName);
  const send = () => channel.postMessage(fingerprint);
  channel.onmessage = ({ data }) => { if (data === query) send(); };
  send();
  return () => { channel.postMessage(`left:${fingerprint}`); channel.close(); };
}

export function observeQueuePresence(announce: (fingerprint: string, present: boolean) => void) {
  const channel = new BroadcastChannel(channelName);
  channel.onmessage = ({ data }) => {
    if (typeof data !== "string") return;
    const match = /^(left:)?([a-f0-9]{64})$/.exec(data);
    if (match) announce(match[2], !match[1]);
  };
  channel.postMessage(query);
  return () => channel.close();
}
