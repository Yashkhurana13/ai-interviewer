// Next runs this once when the server starts: a missing setting stops the start, not the first interview.
export async function register() {
  // The check can end the process, which only the Node.js runtime has.
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
