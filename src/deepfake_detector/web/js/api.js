// Talks to the server: one streamed request per file, one socket per webcam session.

export const MAX_MEGABYTES = 500;
const OFFLINE = "The analysis server isn't responding. Check that it is still running.";

/** Uploads a video and calls onEvent for each progress step and the final report. */
export async function analyse(file, onEvent, signal) {
  const offline = (error) => {
    throw error.name === "AbortError" ? error : new Error(OFFLINE);
  };
  const response = await fetch("api/analyse", { method: "POST", body: file, signal }).catch(offline);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail ?? OFFLINE);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read().catch(offline);
    if (done) break;
    const lines = (pending + value).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === "error") throw new Error(event.message);
      finished = event.type === "report";
      onEvent(event);
    }
  }
  if (!finished) throw new Error(OFFLINE);
}

/** Sends timed JPEG pictures and passes back every message. At most two are in flight. */
export class LiveLink {
  constructor(onMessage, onClose) {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const base = new URL("api/live", location.href);
    this.socket = new WebSocket(`${scheme}://${base.host}${base.pathname}`);
    this.waiting = 0;
    this.sending = Promise.resolve();
    this.socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === "frame") this.waiting -= 1;
      onMessage(message);
    };
    this.socket.onclose = ({ reason }) => onClose(reason || OFFLINE);
  }

  get ready() {
    return this.socket.readyState === WebSocket.OPEN && this.waiting < 2;
  }

  /** Takes the promise of a picture. A later one can be encoded first, so each waits its turn. */
  send(seconds, jpeg) {
    this.waiting += 1;
    const before = this.sending;
    const deliver = async () => {
      const image = await (await jpeg).arrayBuffer();
      await before;
      const packet = new Uint8Array(8 + image.byteLength);
      new DataView(packet.buffer).setFloat64(0, seconds, true);
      packet.set(new Uint8Array(image), 8);
      if (this.socket.readyState === WebSocket.OPEN) this.socket.send(packet);
    };
    this.sending = deliver().catch(() => (this.waiting -= 1)); // skips one that can't be encoded
  }

  close() {
    this.socket.onclose = null;
    this.socket.close();
  }
}
