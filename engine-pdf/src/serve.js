// The worker's side of the talk with the page. { id, op, args } comes in; { id, progress } and at the end { id, result }
// or { id, error } go back.
const STAY_AWAKE = 200; // milliseconds

/** ops: what the page can ask for. moved(result): memory that goes to the page without being copied. */
export function serve(ops, moved = () => []) {
  self.onmessage = async ({ data: { id, op, args } }) => {
    // WebKit 17.0 sometimes sleeps on when a WASM part is ready, and the page would wait for ever. Any timer wakes it.
    const timer = setInterval(() => {}, STAY_AWAKE);
    try {
      const result = await ops[op](args, progress => self.postMessage({ id, progress }));
      self.postMessage({ id, result }, moved(result));
    } catch (error) {
      const { name, message, wrong } = Object(error);
      self.postMessage({ id, error: { name, message, wrong } });
    } finally {
      clearInterval(timer);
    }
  };
  self.postMessage({ ready: true });
}
